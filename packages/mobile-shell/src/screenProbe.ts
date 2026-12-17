/**
 * UX-CRASH-03 on the phone and TV apps (Badger, Parrot): what a screen shows, read from its native tree. The React
 * Native counterpart of `probeScreenContent` in `@space/ui/screen-watchdog` (the web's DOM probe), with the same
 * meaning, for `createScreenWatchdog` of `@space/shared/screenFallback`:
 * - `content`: something to read (non-blank text), see (a picture, an svg, a video) or use (a text field, a switch);
 * - `loading`: only a busy marker (a spinner, the mascot loader's wait, anything under `nativeID="screen-busy"`);
 * - `dialog`: a dialog is open (a native `Modal` in the tree, or one counted by `useScreenDialog`): never judged;
 * - `blank`: none of these.
 * A subtree under `nativeID="screen-chrome"` (the app's top bar, the phone's tab bar) never counts: a screen with only
 * the bar is blank. Inside a busy marker, words and pictures are part of the wait (the spinner's "Loading…", the
 * hovering mascot of the loading screen; the web's decorative svg likewise does not count), while a control still does:
 * a busy screen the user can still type in is not a dead end.
 *
 * The node shape is the one Fabric's `ReactNativeElement` exposes (RN ≥ 0.82, DOM node APIs): `nodeName` `RN:View`,
 * `RN:Paragraph`, `RN:Image`, `RNSVG…`; `nodeType` 1 element, 3 text; `id` the `nativeID`. Pure: no react-native import,
 * so the same rules run under node with `testRendererScreenNode`.
 */
import type { ScreenProbe } from "@space/shared/screenFallback";

export type ScreenNode = {
  nodeType: number;
  nodeName: string;
  id?: string | null;
  childNodes?: ArrayLike<ScreenNode>;
  textContent?: string | null;
  getBoundingClientRect?: () => { width: number; height: number };
};

export const SCREEN_CHROME_ID = "screen-chrome";
export const SCREEN_BUSY_ID = "screen-busy";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const MAX_DEPTH = 200;

const DIALOG = /^RN:(ModalHostView|Modal)$/;
const BUSY = /^RN:(ActivityIndicatorView|AndroidProgressBar|ProgressBarAndroid)$/;
/** Leaves that are something to see on their own. */
const PICTURE = /^(RNSVG|RN:(Image|ImageView|RCTWebView|RNCWebView))|Video|WebView|Mpv|Camera/;
/** Leaves that are something to use on their own. */
const CONTROL = /^RN:(TextInput|AndroidTextInput|SinglelineTextInputView|MultilineTextInputView|Switch|AndroidSwitch|Slider)$/;

const hasSize = (node: ScreenNode): boolean => {
  if (!node.getBoundingClientRect) return true;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

export const probeScreenNode = (root: ScreenNode, options: { dialogOpen?: boolean } = {}): ScreenProbe => {
  if (options.dialogOpen) return "dialog";
  let content = false;
  let busy = false;
  let dialog = false;
  const visit = (node: ScreenNode, inBusy: boolean, depth: number): void => {
    if (content || dialog || depth > MAX_DEPTH) return;
    if (node.nodeType === TEXT_NODE) {
      if (!inBusy && (node.textContent ?? "").trim() !== "") content = true;
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    if (node.id === SCREEN_CHROME_ID) return;
    const name = node.nodeName;
    if (DIALOG.test(name)) {
      dialog = true;
      return;
    }
    let busyHere = inBusy;
    if (node.id === SCREEN_BUSY_ID || BUSY.test(name)) {
      busy = true;
      busyHere = true;
    }
    const control = CONTROL.test(name);
    if (control || PICTURE.test(name)) {
      if ((control || !busyHere) && hasSize(node)) content = true;
      return;
    }
    // A text run is only read when its paragraph has a size: a collapsed label is not something to read.
    if (name === "RN:Paragraph" && !hasSize(node)) return;
    const children = node.childNodes;
    if (!children) return;
    for (let at = 0; at < children.length; at++) visit(children[at]!, busyHere, depth + 1);
  };
  visit(root, false, 0);
  if (dialog) return "dialog";
  if (content) return "content";
  return busy ? "loading" : "blank";
};

/** A `react-test-renderer` JSON node (`toJSON()`), structurally: tests and the apps' screen tests read it. */
export type TestRendererJson = { type: string; props: Record<string, unknown>; children: Array<TestRendererJson | string> | null };

/** react-native host names (as the test mocks render them) to Fabric's native names. */
const TEST_HOSTS: Record<string, string> = {
  View: "RN:View",
  Text: "RN:Paragraph",
  Image: "RN:Image",
  ImageBackground: "RN:Image",
  ActivityIndicator: "RN:ActivityIndicatorView",
  TextInput: "RN:TextInput",
  Switch: "RN:Switch",
  Svg: "RNSVGSvgView",
};

/** The probe's view of a `react-test-renderer` tree, so a screen test checks the same rules the device runs. */
export const testRendererScreenNode = (json: TestRendererJson | TestRendererJson[] | string | null): ScreenNode => {
  if (json === null) return { nodeType: ELEMENT_NODE, nodeName: "RN:View", childNodes: [] };
  if (typeof json === "string") return { nodeType: TEXT_NODE, nodeName: "#text", textContent: json };
  if (Array.isArray(json)) return { nodeType: ELEMENT_NODE, nodeName: "RN:View", childNodes: json.map(testRendererScreenNode) };
  if (json.type === "Modal") {
    if (json.props.visible === false) return { nodeType: ELEMENT_NODE, nodeName: "RN:View", childNodes: [] };
    return { nodeType: ELEMENT_NODE, nodeName: "RN:ModalHostView", childNodes: [] };
  }
  const nativeID = json.props.nativeID;
  return {
    nodeType: ELEMENT_NODE,
    nodeName: TEST_HOSTS[json.type] ?? `RN:${json.type}`,
    id: typeof nativeID === "string" ? nativeID : "",
    childNodes: (json.children ?? []).map(testRendererScreenNode),
  };
};
