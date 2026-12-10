package com.spacefleet.mobileshell

import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.uimanager.UIManagerHelper
import java.lang.ref.WeakReference

/**
 * Keeps Android's edge "back" gesture off one view (UX-NOTICE-04): with gesture navigation a swipe that starts in the
 * screen's edge band goes back, so the notice tab on the right edge could never be dragged open. The view's whole box
 * is excluded (setSystemGestureExclusionRects, Android 10+; the system allows 200dp per edge, the tab is 64dp) for as
 * long as JS holds it, and follows the view's size. Android places the rect with the view, so no window maths.
 */
class EdgeGestureModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private val held = HashMap<Int, Pair<WeakReference<View>, View.OnLayoutChangeListener>>()

    // Tags JS still wants reserved: a release that lands while a reserve is still retrying cancels it.
    private val wanted = HashSet<Int>()

    override fun getName() = NAME

    /** Excludes the view with this React tag. Retries briefly: the JS effect can run before Fabric mounts the view. */
    @ReactMethod
    fun reserve(reactTag: Double) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val tag = reactTag.toInt()
        UiThreadUtil.runOnUiThread {
            wanted.add(tag)
            attach(tag, 0)
        }
    }

    @ReactMethod
    fun release(reactTag: Double) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val tag = reactTag.toInt()
        UiThreadUtil.runOnUiThread {
            wanted.remove(tag)
            detach(tag)
        }
    }

    private fun attach(tag: Int, attempt: Int) {
        if (tag !in wanted || held.containsKey(tag)) return
        val view = runCatching { UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, tag)?.resolveView(tag) }.getOrNull()
        if (view == null) {
            if (attempt < MAX_ATTEMPTS) {
                main.postDelayed({ attach(tag, attempt + 1) }, RETRY_MS)
            } else {
                Log.i(TAG, "reserve tag=$tag: no view after $attempt retries")
            }
            return
        }
        val listener = View.OnLayoutChangeListener { v, _, _, _, _, _, _, _, _ -> exclude(v) }
        view.addOnLayoutChangeListener(listener)
        held[tag] = WeakReference(view) to listener
        exclude(view)
        Log.i(TAG, "reserve tag=$tag ${view.width}x${view.height}px attempt=$attempt")
    }

    private fun detach(tag: Int) {
        val (ref, listener) = held.remove(tag) ?: return
        ref.get()?.let {
            it.removeOnLayoutChangeListener(listener)
            // Fabric recycles views: a recycled one must not keep the exclusion.
            it.systemGestureExclusionRects = emptyList()
        }
        Log.i(TAG, "release tag=$tag")
    }

    private fun exclude(view: View) {
        view.systemGestureExclusionRects = listOf(Rect(0, 0, view.width, view.height))
    }

    override fun invalidate() {
        UiThreadUtil.runOnUiThread {
            wanted.clear()
            held.keys.toList().forEach(::detach)
        }
        super.invalidate()
    }

    companion object {
        const val NAME = "EdgeGestureExclusion"
        private const val TAG = "EdgeGesture"
        private const val MAX_ATTEMPTS = 10
        private const val RETRY_MS = 50L
    }
}
