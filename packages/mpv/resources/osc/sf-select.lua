--
-- Modified mpv select.lua: simplified labels for SpaceBadger UI.
-- Based on upstream mpv player/lua/select.lua (https://github.com/mpv-player/mpv).
-- Copyright (C) mpv contributors. SPDX-License-Identifier: LGPL-2.1-or-later;
-- the licence text is LGPL-2.1.txt in this directory.
--
local utils = require "mp.utils"
local input = require "mp.input"

local options = {
    history_date_format = "%Y-%m-%d %H:%M:%S",
    hide_history_duplicates = true,
}

require "mp.options".read_options(options, nil, function () end)

mp.msg.info("sf-select.lua loaded")

-- MPV-OSC-03: the track / chapter menu (mpv's console, `input.select`) looks
-- like the phone player's track sheet (packages/mobile-mpv-playback/src/
-- components/PlayerControls.tsx): Inter text on an opaque #1f1f22 sheet with
-- rounded corners, the focused row lifted with white at 14% like the TV's
-- focused row. The console draws its menu background in osd-outline-color
-- (osd-border-style is outline-and-shadow) and re-reads its script-opts when
-- they change. Set here so the app and the tests get the same look.
mp.set_property("osd-font", "Inter")
mp.set_property("osd-outline-color", "#1F1F22")
for _, opt in ipairs({
    "console-background_alpha=0",
    "console-corner_radius=16",
    "console-padding=16",
    "console-gap=0.5",
    "console-focused_back_color=#3E3E41",
    "console-focused_color=#FFFFFF",
    "console-match_color=#FFB357",
    -- MPV-OSC-05: the menus keep one on-screen size: the console's font in
    -- pixels times display-hidpi-scale, not scaled with the window height
    -- (its "auto" follows osd-scale-by-window, default yes: osd-height / 720).
    "console-scale_with_window=no",
}) do
    mp.commandv("change-list", "script-opts", "append", opt)
end
local audio_label_overrides = {}
local audio_override_payload = nil
local video_quality_labels = {}

local function show_warning(message)
    mp.msg.warn(message)
    if mp.get_property_native("vo-configured") then
        mp.osd_message(message)
    end
end

local function show_error(message)
    mp.msg.error(message)
    if mp.get_property_native("vo-configured") then
        mp.osd_message(message)
    end
end

mp.add_key_binding(nil, "select-playlist", function ()
    local playlist = {}
    local default_item
    local show = mp.get_property_native("osd-playlist-entry")
    local trailing_slash_pattern = mp.get_property("platform") == "windows"
                                   and "[/\\]+$" or "/+$"

    for i, entry in ipairs(mp.get_property_native("playlist")) do
        playlist[i] = entry.title
        if not playlist[i] or show ~= "title" then
            playlist[i] = entry.filename
            if not playlist[i]:find("://") then
                playlist[i] = select(2, utils.split_path(
                    playlist[i]:gsub(trailing_slash_pattern, "")))
            end
        end
        if entry.title and show == "both" then
            playlist[i] = string.format("%s (%s)", entry.title, playlist[i])
        end

        if entry.playing then
            default_item = i
        end
    end

    if #playlist == 0 then
        show_warning("The playlist is empty.")
        return
    end

    input.select({
        prompt = "Select a playlist entry:",
        items = playlist,
        default_item = default_item,
        submit = function (index)
            mp.commandv("playlist-play-index", index - 1)
        end,
    })
end)

local function format_flags(track)
    local flags = ""

    for _, flag in ipairs({
        "default", "forced", "dependent", "visual-impaired", "hearing-impaired",
        "image", "external"
    }) do
        if track[flag] then
            flags = flags .. flag .. " "
        end
    end

    if flags == "" then
        return ""
    end

    return " [" .. flags:sub(1, -2) .. "]"
end

local function label_from_height(height)
    if not height then
        return nil
    end
    if height >= 2160 then
        return "4K"
    end
    if height >= 1440 then
        return "1440p"
    end
    if height >= 1000 then
        return "1080p"
    end
    if height >= 1080 then
        return "1080p"
    end
    if height >= 720 then
        return "720p"
    end
    if height >= 480 then
        return "480p"
    end
    if height >= 420 then
        return "420p"
    end
    if height >= 360 then
        return "360p"
    end
    if height >= 240 then
        return "240p"
    end
    if height >= 144 then
        return "144p"
    end
    return tostring(height) .. "p"
end

local function label_from_dimensions(width, height)
    if width then
        if width >= 3800 then
            return "4K"
        end
        if width >= 2560 and (not height or height >= 1200) then
            return "1440p"
        end
        if width >= 1900 then
            return "1080p"
        end
    end
    return label_from_height(height)
end

local function strip_suffix_flags(label)
    if not label or label == "" then
        return label
    end
    local cleaned = label
    local changed = true
    while changed do
        changed = false
        local next_label = cleaned:gsub("%s*%b[]%s*$", "")
        if next_label ~= cleaned then
            cleaned = next_label
            changed = true
        end
        next_label = cleaned:gsub("%s*%b()%s*$", "")
        if next_label ~= cleaned then
            cleaned = next_label
            changed = true
        end
    end
    return cleaned
end

local function is_generic_audio_label(label)
    if not label or label == "" then
        return true
    end
    local normalized = label:lower():gsub("%s+", "")
    return normalized == "audio" or normalized == "unknown" or normalized == "und"
end

local function rebuild_audio_label_overrides()
    audio_label_overrides = {}
    if type(audio_override_payload) ~= "table" then
        return
    end
    local audio_tracks = {}
    for _, track in ipairs(mp.get_property_native("track-list") or {}) do
        if track.type == "audio" and track.id then
            audio_tracks[#audio_tracks + 1] = track
        end
    end
    for index, track in ipairs(audio_tracks) do
        local payload = audio_override_payload[index]
        if type(payload) == "table" then
            local label = strip_suffix_flags(payload.title) or strip_suffix_flags(payload.label)
            if label and label ~= "" then
                audio_label_overrides[track.id] = label
            end
        end
    end
end

-- PLAY-TRACK-15: the quality the app stores for this rung, or nil. Rungs that share a bitrate are told apart by their
-- order, the same in the app's list and in track-list (hlsVariantPick.ts does the same on the app's side).
local function stored_quality_label(track)
    local bitrate = track["hls-bitrate"]
    if not bitrate then
        return nil
    end
    local rank = 0
    for _, other in ipairs(mp.get_property_native("track-list") or {}) do
        if other.type == "video" and other["hls-bitrate"] == bitrate then
            rank = rank + 1
            if other.id == track.id then
                break
            end
        end
    end
    for _, entry in ipairs(video_quality_labels) do
        if type(entry) == "table" and entry.bitrate == bitrate then
            rank = rank - 1
            if rank == 0 then
                return entry.label ~= "" and entry.label or nil
            end
        end
    end
    return nil
end

local function format_track_label(track)
    if track.type == "video" then
        local stored = stored_quality_label(track)
        if stored then
            return stored
        end
        local width = track["demux-w"] or track.w
        local height = track["demux-h"] or track.h
        return label_from_dimensions(width, height) or strip_suffix_flags(track.title) or "Video"
    end
    if track.type == "audio" then
        if track.id and audio_label_overrides[track.id] and audio_label_overrides[track.id] ~= "" then
            return audio_label_overrides[track.id]
        end
        local title = strip_suffix_flags(track.title)
        if title and not is_generic_audio_label(title) then
            return title
        end
        return track.lang or "Audio"
    end
    if track.type == "sub" then
        return strip_suffix_flags(track.title) or track.lang or "Subtitle"
    end
    return strip_suffix_flags(track.title) or track.lang or track.type
end

local function apply_audio_json(payload)
    local ok, list = pcall(utils.parse_json, payload or "")
    if not ok or type(list) ~= "table" then
        audio_override_payload = nil
        audio_label_overrides = {}
        return
    end
    audio_override_payload = list
    rebuild_audio_label_overrides()
end

mp.observe_property("track-list", "native", function ()
    rebuild_audio_label_overrides()
end)

mp.register_script_message("sf-audio-json", apply_audio_json)

local function apply_video_json(payload)
    local ok, list = pcall(utils.parse_json, payload or "")
    video_quality_labels = ok and type(list) == "table" and list or {}
end

mp.register_script_message("sf-video-json", apply_video_json)

-- PLAY-TRACK-07: a subtitle cut into 5-minute pieces (PLAY-TRACK-10) is in mpv as one track per piece it holds (the
-- piece for now and the one ahead). The app names the piece files on `sf-subtitle-pieces-json` (`files`: path -> sort
-- key, the id of the subtitle's first track in this file) before it adds them, so the menu shows each subtitle once,
-- where it was, even when it opens the moment a piece lands (#8061). Cleared on every new file: track ids restart
-- there, and the app re-sends its list once it sees the new file's tracks.
local piece_files = {}

local function apply_subtitle_pieces_json(payload)
    local ok, view = pcall(utils.parse_json, payload or "")
    piece_files = {}
    if ok and type(view) == "table" and type(view.files) == "table" then
        for path, key in pairs(view.files) do
            piece_files[path] = tonumber(key)
        end
    end
    mp.msg.info("subtitle pieces: menu list " .. (payload or ""))
end

mp.register_script_message("sf-subtitle-pieces-json", apply_subtitle_pieces_json)
mp.register_event("start-file", function ()
    piece_files = {}
end)

-- The subtitle tracks the menu lists, each at its subtitle's place: of a subtitle's pieces, the current track
-- (`current_id`) when it is one of them, else the first.
local function menu_sub_tracks(tracks, current_id)
    local function piece_key(track)
        return piece_files[track["external-filename"] or ""]
    end
    local shown = {}
    local row_of = {}
    for _, track in ipairs(tracks) do
        local key = piece_key(track)
        local row = key and row_of[key]
        if not row then
            shown[#shown + 1] = track
            if key then row_of[key] = #shown end
        elseif track.id == current_id then
            shown[row] = track
        end
    end
    table.sort(shown, function (a, b)
        local place_a, place_b = piece_key(a) or a.id, piece_key(b) or b.id
        if place_a ~= place_b then return place_a < place_b end
        return a.id < b.id
    end)
    return shown
end

-- PLAY-TRACK-14: an audio pick made before mpv can switch safely waits here.
-- mpv refreshes a newly selected track with a demuxer seek to `time-pos - 1 s`;
-- FFmpeg's HLS demuxer refuses a seek before the start of the film, and the
-- new track is then read from the read-ahead position: the sound stops and the
-- film ends or jumps ahead (#8001).
-- A copy of MPV_TRACK_SWITCH_SAFE_SECONDS in @space/mpv-protocol: mpv scripts
-- share no module path here.
local TRACK_SWITCH_SAFE_SECONDS = 1.25
local waiting_aid = nil

-- PLAY-TRACK-14: once mpv has read the film to its end, a switched track can
-- stall playback for good. mpv 0.41's refresh seek (demux.c
-- initiate_refresh_seek) keeps the "end reached" flag until its demuxer thread
-- runs the seek; when the decoders ask for packets before that, nothing makes
-- the thread read again. A normal seek to the same place clears the flag and
-- restarts reading, whatever the order (#8181).
-- Same rule as `switchAudioTrack` in @space/mpv-protocol.
local function switch_audio(aid)
    local cache = mp.get_property_native("demuxer-cache-state")
    local read_to_end = type(cache) == "table" and cache.eof == true
    mp.set_property("aid", aid)
    if aid ~= "no" and read_to_end and not mp.get_property_native("eof-reached") then
        mp.msg.info("audio switch aid=" .. aid .. ": film read to its end, seeking in place to keep reading")
        mp.commandv("no-osd", "seek", "0", "relative+exact")
    end
end

local function apply_waiting_aid(_, time_pos)
    if not waiting_aid or not time_pos or time_pos < TRACK_SWITCH_SAFE_SECONDS then
        return
    end
    local aid = waiting_aid
    waiting_aid = nil
    mp.unobserve_property(apply_waiting_aid)
    mp.msg.info("audio pick aid=" .. aid .. " applied at " .. time_pos .. " s")
    switch_audio(aid)
end

local function drop_waiting_aid(reason)
    if waiting_aid then
        mp.msg.info("audio pick aid=" .. waiting_aid .. " no longer waits: " .. reason)
        waiting_aid = nil
        mp.unobserve_property(apply_waiting_aid)
    end
end

-- The app's reload carries the pick as its own `aid`; another film has other ids.
mp.register_event("start-file", function () drop_waiting_aid("a new file loads") end)

-- Select track `value` ("no" or a track id) of `property` ("aid", "sid", …).
local function set_track(property, value)
    if property == "aid" then
        if waiting_aid then
            drop_waiting_aid("another audio pick")
            -- Back to the track that still plays: nothing to switch.
            if value == mp.get_property_native("aid") then
                return
            end
        end
        local time_pos = mp.get_property_number("time-pos")
        if value ~= "no" and mp.get_property("file-format") == "hls"
            and (not time_pos or time_pos < TRACK_SWITCH_SAFE_SECONDS) then
            waiting_aid = value
            mp.msg.info("audio pick aid=" .. value .. " waits for " .. TRACK_SWITCH_SAFE_SECONDS ..
                        " s of playback (now " .. tostring(time_pos) .. ")")
            mp.observe_property("time-pos", "number", apply_waiting_aid)
            return
        end
        switch_audio(value)
        return
    end
    mp.set_property(property, value)
end

-- Whether the user has `track` selected; a waiting audio pick counts as selected.
local function track_is_selected(track)
    if waiting_aid and track.type == "audio" then
        return track.id == waiting_aid
    end
    return track.selected
end

local function format_track(track)
    return (track_is_selected(track) and "●" or "○") .. " " .. format_track_label(track)
end

-- Tell the app which track the user picked (issue #25 P18). mpv's IPC turns
-- this into a `client-message` the renderer stores, so a quality / ABR reload
-- (`loadfile … replace`) carries the pick instead of reverting to the default
-- track. aid/sid are carried on reloads; a vid pick is a quality pick the
-- app turns into a manual format switch that stops ABR (issue #25 P19).
-- Other properties (secondary-sid) are not sent.
-- Channel name: LUA_OUTBOUND_CHANNELS.TRACK_PICKED in @space/mpv-protocol.
local track_property_for_type = { audio = "aid", sub = "sid", video = "vid" }
local function emit_track_picked(property, value)
    if property ~= "aid" and property ~= "sid" and property ~= "vid" then
        return
    end
    local encoded = tostring(value)
    mp.msg.info("track picked in OSC: " .. property .. "=" .. encoded)
    mp.commandv("script-message", "sf-track-picked", property, encoded)
end

mp.add_key_binding(nil, "select-track", function ()
    local tracks = {}

    for i, track in ipairs(mp.get_property_native("track-list")) do
        tracks[i] = (track.image and "Image" or
                     track.type:sub(1, 1):upper() .. track.type:sub(2)) .. ": " ..
                    format_track(track)
    end

    if #tracks == 0 then
        show_warning("No available tracks.")
        return
    end

    input.select({
        prompt = "Select a track:",
        items = tracks,
        submit = function (id)
            local track = mp.get_property_native("track-list/" .. id - 1)
            if track then
                local value = track_is_selected(track) and "no" or track.id
                local property = track_property_for_type[track.type]
                set_track(property, value)
                emit_track_picked(property, value)
            end
        end,
    })
end)

-- Label of the subtitle menu's "Off" row. The app pushes the UI-language string
-- (i18n `player.subtitlesOff`: "Off" / "Aucun") on `sf-labels-json`; "Off" is the
-- fallback until it arrives. Channel name: LUA_CHANNELS.LABELS_JSON in @space/mpv-protocol.
local subtitles_off_label = "Off"
-- Label of the subtitle menu's "Get more subtitles…" row (PLAY-SUBGET-02), also
-- pushed on `sf-labels-json`. Empty (the default) hides the row: the app sends
-- it when this film or episode can be searched, by catalog id or by title
-- (PLAY-SUBGET-24).
local get_more_subtitles_label = ""
-- Label of the menu's last row, "Add a subtitle file…" (PLAY-SUBGET-23), pushed
-- on `sf-labels-json` when the app can store a subtitle; empty hides it.
local add_subtitle_file_label = ""

-- The track menus' prompts and empty-state lines, also pushed on `sf-labels-json`
-- in the UI language (i18n `player.menu*`); English until the app's payload arrives.
local menu_text = {
    selectSubtitle = "Select a subtitle:",
    selectSecondarySubtitle = "Select a secondary subtitle:",
    selectAudioTrack = "Select an audio track:",
    selectVideoTrack = "Select a video track:",
    noSubtitles = "No available subtitles.",
    noAudioTracks = "No available audio tracks.",
    noVideoTracks = "No available video tracks.",
}

local function apply_labels_json(payload)
    local ok, parsed = pcall(utils.parse_json, payload or "")
    if not ok or type(parsed) ~= "table" then
        return
    end
    if type(parsed.subtitlesOff) == "string" and parsed.subtitlesOff ~= "" then
        subtitles_off_label = parsed.subtitlesOff
    end
    if type(parsed.getMoreSubtitles) == "string" then
        get_more_subtitles_label = parsed.getMoreSubtitles
    end
    if type(parsed.addSubtitleFile) == "string" then
        add_subtitle_file_label = parsed.addSubtitleFile
    end
    for key in pairs(menu_text) do
        if type(parsed[key]) == "string" and parsed[key] ~= "" then
            menu_text[key] = parsed[key]
        end
    end
end

mp.register_script_message("sf-labels-json", apply_labels_json)

-- mpv reports an off track property as `false` over the property API ("no" when
-- set); both mean "no track selected".
local function track_property_is_off(value)
    return value == nil or value == false or value == "no"
end

-- Marks the "Off" row in `rows` (every other row is a track-list entry).
local OFF_ROW = { off = true, id = 0 }
-- Marks the subtitle menu's last row, "Get more subtitles…" (PLAY-SUBGET-02).
local FETCH_ROW = { fetch = true, id = -1 }
-- Marks "Add a subtitle file…" (PLAY-SUBGET-23), the menu's last row.
local ADD_FILE_ROW = { add_file = true, id = -3 }
-- Channel name: LUA_OUTBOUND_CHANNELS.SUBTITLE_FETCH in @space/mpv-protocol.
local function emit_subtitle_fetch(...)
    mp.commandv("script-message", "sf-subtitle-fetch", ...)
end

-- The subtitle menu (property "sid") leads with an "Off" row so a subtitle can be
-- turned off without re-submitting the selected track (#25, Orchard: single French
-- subtitle, nothing to click to turn it off). The Off row is the current row, and
-- the cursor's start row, whenever no subtitle is selected. Every other menu
-- (aid, secondary-sid) keeps its toggle: submitting the selected track turns it off.
local function open_track_menu(property, type, prompt, warning)
    local with_off = property == "sid"
    local with_fetch = with_off and get_more_subtitles_label ~= ""
    local tracks = {}
    local track_id = property == "aid" and waiting_aid or mp.get_property_native(property)

    for _, track in ipairs(mp.get_property_native("track-list")) do
        if track.type == type then
            tracks[#tracks + 1] = track
        end
    end
    if type == "sub" then
        tracks = menu_sub_tracks(tracks, track_id)
    end

    -- The subtitle menu always opens, with nothing searched: Off, every subtitle
    -- the title already has, then "Get more subtitles…", the only row that
    -- searches online (PLAY-SUBGET-24), and "Add a subtitle file…"
    -- (PLAY-SUBGET-23). With no track and neither row it still opens, holding
    -- Off alone, like the phone's menu: the subtitles button never answers with
    -- nothing (Chris 2026-11-18). Other menus with nothing to pick warn.
    if #tracks == 0 and not with_off then
        show_warning(warning)
        return
    end

    local rows = {}
    local items = {}
    local default_item

    if with_off then
        rows[1] = OFF_ROW
        items[1] = (track_property_is_off(track_id) and "●" or "○") .. " " .. subtitles_off_label
        if track_property_is_off(track_id) then
            default_item = 1
        end
    end
    for _, track in ipairs(tracks) do
        rows[#rows + 1] = track
        items[#items + 1] = format_track(track)
        if track.id == track_id then
            default_item = #items
        end
    end
    if with_fetch then
        rows[#rows + 1] = FETCH_ROW
        items[#items + 1] = "+ " .. get_more_subtitles_label
    end
    if with_off and add_subtitle_file_label ~= "" then
        rows[#rows + 1] = ADD_FILE_ROW
        items[#items + 1] = "+ " .. add_subtitle_file_label
    end

    -- Test-only introspection for the e2e-ultimate OSC checks (issue #25):
    -- the menu's exact entries, their track ids (0 = the Off row, -1 = "Get
    -- more subtitles…", -3 = "Add a subtitle file…") and the cursor's start
    -- row. Published only under SF_E2E=1; no behaviour change.
    local e2e = os.getenv("SF_E2E") == "1"
    if e2e then
        local ids = {}
        for i, row in ipairs(rows) do
            ids[i] = row.id
        end
        mp.set_property_native("user-data/sf/e2e/select", {
            open = true, property = property, type = type, prompt = prompt,
            items = items, ids = ids, default_item = default_item or 0,
            openedAt = mp.get_time(),
        })
    end

    input.select({
        prompt = prompt,
        items = items,
        default_item = default_item,
        submit = function (id)
            local row = rows[id]
            if e2e then
                mp.set_property_native("user-data/sf/e2e/select", { open = false, submitted = row.id })
            end
            if row == FETCH_ROW then
                emit_subtitle_fetch("open")
                return
            end
            if row == ADD_FILE_ROW then
                emit_subtitle_fetch("add-file")
                return
            end
            local value
            if row == OFF_ROW then
                value = "no"
            elseif with_off then
                -- Explicit pick: submitting the current subtitle keeps it on.
                value = row.id
            else
                value = track_is_selected(row) and "no" or row.id
            end
            -- Re-setting the value mpv already has makes it refresh-seek (the
            -- replay loop sf.lua's "select" sub-add avoids): skip it, but still
            -- report the pick so the app records it.
            if not (with_off and ((row == OFF_ROW and track_property_is_off(mp.get_property_native(property)))
                                  or (row ~= OFF_ROW and row.selected))) then
                set_track(property, value)
            end
            emit_track_picked(property, value)
        end,
        closed = function ()
            if e2e and (mp.get_property_native("user-data/sf/e2e/select") or {}).open then
                mp.set_property_native("user-data/sf/e2e/select", { open = false })
            end
        end,
    })
end

-- PLAY-TRACK-13: a `loadfile … replace` (a quality or ABR reload) empties
-- track-list until the new file is loaded, so a menu built then
-- would say "No available audio tracks." on a file with three (#5930, c002 run
-- 65897: click 17 ms before an ABR reload). A menu asked for during a load opens
-- once the file plays (playback-restart, after the app's file-loaded sub-adds),
-- from the file's own track-list; the last one asked for wins. A load that ends
-- with nothing playing (idle) opens it on what is there.
-- start-file comes late: mpv empties track-list as it closes the old file, and
-- sends the event only once that is done (260 ms on a loaded Mac, #8060). So an
-- empty track-list while mpv is not idle is a load too.
local file_loading = false
local deferred_menu = nil

local function is_file_loading()
    return file_loading
        or (mp.get_property_native("idle-active") == false and #mp.get_property_native("track-list", {}) == 0)
end

local function open_deferred_menu()
    file_loading = false
    local menu = deferred_menu
    deferred_menu = nil
    if menu then
        mp.msg.info("opening the " .. menu.property .. " menu asked for during the load")
        open_track_menu(menu.property, menu.type, menu.prompt, menu.warning)
    end
end

mp.register_event("start-file", function ()
    file_loading = true
end)
mp.register_event("playback-restart", open_deferred_menu)
mp.observe_property("idle-active", "bool", function (_, idle)
    if idle then
        open_deferred_menu()
    end
end)

local function select_track(property, type, prompt, warning)
    if is_file_loading() then
        mp.msg.info("the " .. property .. " menu was asked for during a file load: it opens once the file plays")
        deferred_menu = { property = property, type = type, prompt = prompt, warning = warning }
        return
    end
    open_track_menu(property, type, prompt, warning)
end

mp.add_key_binding(nil, "select-sid", function ()
    select_track("sid", "sub", menu_text.selectSubtitle, menu_text.noSubtitles)
end)

-- "Get more subtitles…" (PLAY-SUBGET-02): the app runs the search, download
-- and storage and tells this script what to draw over the paused video on
-- `sf-subtitle-fetch-json` (LUA_CHANNELS.SUBTITLE_FETCH_JSON):
--   { panel = text, dismissable = bool }  a centred panel ("Looking for subtitles…",
--                                         "Downloading"); Escape leaves it when dismissable
--   { list = { prompt, items = { { key, label } } } }  the language list (this menu)
--   { title = { prompt, field, query } }  the title field (PLAY-SUBGET-24): a media
--                                         with no catalog id is searched by the film or
--                                         show the user names
--   { confirm = { title, body, confirm, keep } }  "Replace your French subtitle?"
--                                         (PLAY-SUBGET-18): a fetched subtitle's row
--                                         ("♻ French · Try another version") was picked
--   { close = true }                      nothing
-- Answers go back on `sf-subtitle-fetch`: "pick" <key>, "title" <text>,
-- "replace" / "keep" (the confirmation's two buttons; Enter replaces, Escape
-- keeps), or "cancel" when the list, the field or a dismissable panel is left.
-- MPV-OSC-05: drawn in logical pixels (OSD pixels / display-hidpi-scale), so the
-- panel keeps one on-screen size whatever the window size; re-laid out on resize.
local fetch_panel = mp.create_osd_overlay("ass-events")
local fetch_panel_shown = nil
local FETCH_DISMISS_BINDING = "sf-subtitle-fetch-dismiss"
-- The confirmation's keys and click (PLAY-SUBGET-18).
local CONFIRM_BINDINGS = {
    "sf-subtitle-fetch-confirm-enter",
    "sf-subtitle-fetch-confirm-kp-enter",
    "sf-subtitle-fetch-confirm-esc",
    "sf-subtitle-fetch-confirm-click",
}
-- The confirmation shown (its view), and its two buttons' rects in logical px.
local fetch_confirm_shown = nil
local fetch_confirm_buttons = {}
local FETCH_PANEL_WIDTH = 640
-- Logical px kept clear on each side of a panel narrowed to fit a small window.
local FETCH_PANEL_SIDE_MARGIN = 16
local FETCH_PANEL_CHARS_PER_LINE = 44

local function ass_escape(text)
    return (text:gsub("\\", "\\\239\187\191"):gsub("{", "\\{"):gsub("}", "\\}"))
end

-- Breaks the panel's text into lines that fit the panel (libass wraps at the
-- screen's edges, not the panel's): 44 characters at the full width, fewer in
-- a panel narrowed to fit the window.
local function wrap_panel_text(text, chars_per_line)
    local lines, line = {}, ""
    for word in text:gmatch("%S+") do
        if line ~= "" and #line + 1 + #word > chars_per_line then
            lines[#lines + 1] = line
            line = word
        else
            line = line == "" and word or (line .. " " .. word)
        end
    end
    if line ~= "" then lines[#lines + 1] = line end
    return lines
end

local function publish_fetch_e2e(state)
    if os.getenv("SF_E2E") == "1" then
        mp.set_property_native("user-data/sf/e2e/subtitle-fetch", state)
    end
end

local function hide_fetch_panel()
    mp.remove_key_binding(FETCH_DISMISS_BINDING)
    for _, name in ipairs(CONFIRM_BINDINGS) do
        mp.remove_key_binding(name)
    end
    fetch_panel_shown = nil
    fetch_confirm_shown = nil
    fetch_confirm_buttons = {}
    fetch_panel.data = ""
    fetch_panel:update()
end

-- `text` is the raw panel text; it is wrapped here, for the panel's width at
-- this window size.
local function draw_fetch_panel(text)
    local osd_w, osd_h = mp.get_osd_size()
    local hidpi = mp.get_property_number("display-hidpi-scale", 1)
    if not hidpi or hidpi <= 0 then hidpi = 1 end
    if not osd_w or osd_w <= 0 or not osd_h or osd_h <= 0 then osd_w, osd_h = 1280, 720 end
    fetch_panel.res_x, fetch_panel.res_y = osd_w / hidpi, osd_h / hidpi
    -- One fixed width, narrowed only when the window is too small for it.
    local w = math.min(FETCH_PANEL_WIDTH, fetch_panel.res_x - 2 * FETCH_PANEL_SIDE_MARGIN)
    local chars = math.max(8, math.floor(FETCH_PANEL_CHARS_PER_LINE * w / FETCH_PANEL_WIDTH))
    local lines = {}
    for i, line in ipairs(wrap_panel_text(text, chars)) do
        lines[i] = ass_escape(line)
    end
    local height = 56 + 36 * math.max(#lines, 1)
    local cx, cy = fetch_panel.res_x / 2, fetch_panel.res_y / 2
    local h = height
    fetch_panel.data = string.format(
        "{\\an5\\pos(%d,%d)\\bord0\\shad0\\1c&H221F1F&\\p1}m 0 0 l %d 0 %d %d 0 %d{\\p0}\n" ..
        "{\\an5\\pos(%d,%d)\\bord0\\shad0\\fnInter\\fs28\\1c&HFFFFFF&\\q2}%s",
        cx, cy, w, w, h, h, cx, cy, table.concat(lines, "\\N"))
    fetch_panel:update()
end

-- A filled rectangle at (l, t), w x h, colour `bgr` (ASS BGR hex).
local function ass_box(l, t, w, h, bgr)
    return string.format("{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&H%s&\\p1}m 0 0 l %d 0 %d %d 0 %d{\\p0}",
        l, t, bgr, w, w, h, h)
end

-- The confirmation before a fetched subtitle is replaced (PLAY-SUBGET-18): the
-- same sheet as the panel, a bold title, the explanation, then "Keep the current
-- one" and the primary "Replace it" (amber, dark text, like sf.lua's Save).
local function draw_fetch_confirm(confirm)
    local osd_w, osd_h = mp.get_osd_size()
    local hidpi = mp.get_property_number("display-hidpi-scale", 1)
    if not hidpi or hidpi <= 0 then hidpi = 1 end
    if not osd_w or osd_w <= 0 or not osd_h or osd_h <= 0 then osd_w, osd_h = 1280, 720 end
    fetch_panel.res_x, fetch_panel.res_y = osd_w / hidpi, osd_h / hidpi
    local w = math.floor(math.min(FETCH_PANEL_WIDTH, fetch_panel.res_x - 2 * FETCH_PANEL_SIDE_MARGIN))
    local chars = math.max(8, math.floor(FETCH_PANEL_CHARS_PER_LINE * w / FETCH_PANEL_WIDTH))
    local title_lines, body_lines = {}, {}
    for i, line in ipairs(wrap_panel_text(confirm.title, chars)) do title_lines[i] = ass_escape(line) end
    -- The body is smaller (24 vs 28): a few more characters fit a line.
    for i, line in ipairs(wrap_panel_text(confirm.body, math.floor(chars * 28 / 24))) do body_lines[i] = ass_escape(line) end
    local pad, button_h, gap = 32, 52, 16
    local title_h = 36 * math.max(#title_lines, 1)
    local body_h = #body_lines > 0 and (12 + 32 * #body_lines) or 0
    local h = pad + title_h + body_h + 28 + button_h + pad
    local left, top = math.floor((fetch_panel.res_x - w) / 2), math.floor((fetch_panel.res_y - h) / 2)
    -- Buttons sized to their labels (Inter at 24 is ~0.55 em a character), right-aligned, primary last.
    local function button_w(label)
        local _, count = label:gsub("[^\128-\191]", "")
        return math.min(math.floor(count * 24 * 0.55) + 48, math.floor((w - 2 * pad - gap) / 2))
    end
    local confirm_w, keep_w = button_w(confirm.confirm), button_w(confirm.keep)
    local by = top + h - pad - button_h
    local confirm_l = left + w - pad - confirm_w
    local keep_l = confirm_l - gap - keep_w
    fetch_confirm_buttons = {
        replace = { left = confirm_l, top = by, right = confirm_l + confirm_w, bottom = by + button_h },
        keep = { left = keep_l, top = by, right = keep_l + keep_w, bottom = by + button_h },
    }
    local parts = {
        ass_box(left, top, w, h, "221F1F"),
        string.format("{\\an7\\pos(%d,%d)\\bord0\\shad0\\fnInter\\b1\\fs28\\1c&HFFFFFF&\\q2}%s",
            left + pad, top + pad, table.concat(title_lines, "\\N")),
    }
    if #body_lines > 0 then
        parts[#parts + 1] = string.format("{\\an7\\pos(%d,%d)\\bord0\\shad0\\fnInter\\fs24\\1c&HC8CCD4&\\q2}%s",
            left + pad, top + pad + title_h + 12, table.concat(body_lines, "\\N"))
    end
    parts[#parts + 1] = ass_box(keep_l, by, keep_w, button_h, "30241F")
    parts[#parts + 1] = string.format("{\\an5\\pos(%d,%d)\\bord0\\shad0\\fnInter\\fs24\\1c&HF2F4F8&}%s",
        keep_l + math.floor(keep_w / 2), by + button_h / 2, ass_escape(confirm.keep))
    parts[#parts + 1] = ass_box(confirm_l, by, confirm_w, button_h, "57B3FF")
    parts[#parts + 1] = string.format("{\\an5\\pos(%d,%d)\\bord0\\shad0\\fnInter\\b1\\fs24\\1c&H1A1A1A&}%s",
        confirm_l + math.floor(confirm_w / 2), by + button_h / 2, ass_escape(confirm.confirm))
    fetch_panel.data = table.concat(parts, "\n")
    fetch_panel:update()
end

local function redraw_fetch_panel()
    if fetch_confirm_shown then
        draw_fetch_confirm(fetch_confirm_shown)
    elseif fetch_panel_shown then
        draw_fetch_panel(fetch_panel_shown)
    end
end

mp.observe_property("osd-dimensions", "native", redraw_fetch_panel)
mp.observe_property("display-hidpi-scale", "number", redraw_fetch_panel)

-- The same opaque #1F1F22 sheet and Inter text as the track menus (MPV-OSC-03).
local function show_fetch_panel(text, dismissable)
    fetch_panel_shown = text
    draw_fetch_panel(text)
    mp.remove_key_binding(FETCH_DISMISS_BINDING)
    if dismissable then
        mp.add_forced_key_binding("ESC", FETCH_DISMISS_BINDING, function ()
            hide_fetch_panel()
            publish_fetch_e2e({ closed = true })
            emit_subtitle_fetch("cancel")
        end)
    end
    publish_fetch_e2e({ panel = text, dismissable = dismissable == true })
end

-- "Replace it" (Enter, a click) or "Keep the current one" (Escape, a click).
local function answer_fetch_confirm(action)
    if not fetch_confirm_shown then return end
    mp.msg.info("[sf-subtitle-fetch] confirmation answered: " .. action)
    hide_fetch_panel()
    publish_fetch_e2e(action == "replace" and { confirmed = true } or { kept = true })
    emit_subtitle_fetch(action)
end

local function show_fetch_confirm(view)
    hide_fetch_panel()
    local confirm = {
        title = tostring(view.title or ""),
        body = tostring(view.body or ""),
        confirm = tostring(view.confirm or ""),
        keep = tostring(view.keep or ""),
    }
    fetch_confirm_shown = confirm
    draw_fetch_confirm(confirm)
    mp.add_forced_key_binding("ENTER", CONFIRM_BINDINGS[1], function () answer_fetch_confirm("replace") end)
    mp.add_forced_key_binding("KP_ENTER", CONFIRM_BINDINGS[2], function () answer_fetch_confirm("replace") end)
    mp.add_forced_key_binding("ESC", CONFIRM_BINDINGS[3], function () answer_fetch_confirm("keep") end)
    mp.add_forced_key_binding("MBTN_LEFT", CONFIRM_BINDINGS[4], function ()
        local mx, my = mp.get_mouse_pos()
        local hidpi = mp.get_property_number("display-hidpi-scale", 1)
        if not hidpi or hidpi <= 0 then hidpi = 1 end
        local x, y = (mx or -1) / hidpi, (my or -1) / hidpi
        for action, r in pairs(fetch_confirm_buttons) do
            if x >= r.left and x <= r.right and y >= r.top and y <= r.bottom then
                answer_fetch_confirm(action)
                return
            end
        end
    end)
    publish_fetch_e2e({ confirm = confirm })
end

local function show_fetch_list(list)
    hide_fetch_panel()
    local keys, items = {}, {}
    for i, item in ipairs(list.items or {}) do
        keys[i] = tostring(item.key)
        items[i] = tostring(item.label)
    end
    local submitted = false
    publish_fetch_e2e({ list = items, keys = keys, prompt = list.prompt })
    input.select({
        prompt = list.prompt or "",
        items = items,
        submit = function (index)
            submitted = true
            publish_fetch_e2e({ picked = keys[index] })
            emit_subtitle_fetch("pick", keys[index])
        end,
        closed = function ()
            if not submitted then
                publish_fetch_e2e({ closed = true })
                emit_subtitle_fetch("cancel")
            end
        end,
    })
end

-- The title field (PLAY-SUBGET-24): mpv's console text input, prefilled with the
-- title the app shows (never the file name, PLAY-SUBGET-14). Enter sends the text
-- and closes it; Escape cancels like the list.
local function show_fetch_title(title)
    hide_fetch_panel()
    local prompt = tostring(title.prompt or "")
    local field = tostring(title.field or "")
    if field ~= "" then
        prompt = (prompt ~= "" and (prompt .. " ") or "") .. field .. ":"
    end
    local query = tostring(title.query or "")
    local submitted = false
    publish_fetch_e2e({ title = query, prompt = prompt })
    input.get({
        prompt = prompt,
        default_text = query,
        cursor_position = #query + 1,
        submit = function (text)
            if submitted then return end
            submitted = true
            publish_fetch_e2e({ titled = text })
            emit_subtitle_fetch("title", text)
            input.terminate()
        end,
        closed = function ()
            if not submitted then
                publish_fetch_e2e({ closed = true })
                emit_subtitle_fetch("cancel")
            end
        end,
    })
end

mp.register_script_message("sf-subtitle-fetch-json", function (payload)
    local ok, view = pcall(utils.parse_json, payload or "")
    if not ok or type(view) ~= "table" then
        return
    end
    if type(view.panel) == "string" then
        show_fetch_panel(view.panel, view.dismissable == true)
    elseif type(view.list) == "table" then
        show_fetch_list(view.list)
    elseif type(view.title) == "table" then
        show_fetch_title(view.title)
    elseif type(view.confirm) == "table" then
        show_fetch_confirm(view.confirm)
    elseif view.close then
        hide_fetch_panel()
        publish_fetch_e2e({ closed = true })
    end
end)

mp.add_key_binding(nil, "select-secondary-sid", function ()
    select_track("secondary-sid", "sub", menu_text.selectSecondarySubtitle,
                 menu_text.noSubtitles)
end)

mp.add_key_binding(nil, "select-aid", function ()
    select_track("aid", "audio", menu_text.selectAudioTrack,
                 menu_text.noAudioTracks)
end)

mp.add_key_binding(nil, "select-vid", function ()
    select_track("vid", "video", menu_text.selectVideoTrack,
                 menu_text.noVideoTracks)
end)

-- Times like the phone player's formatTime (and tog4in1's timecodes, MPV-OSC-03):
-- m:ss, h:mm:ss from one hour. A copy: mpv scripts share no module path here.
local function format_time(seconds)
    if not seconds or seconds ~= seconds or seconds <= 0 or seconds == math.huge then
        return "0:00"
    end
    local h = math.floor(seconds / 3600)
    local m = math.floor((seconds % 3600) / 60)
    local s = math.floor(seconds % 60)
    if h > 0 then
        return string.format("%d:%02d:%02d", h, m, s)
    end
    return string.format("%d:%02d", m, s)
end

mp.add_key_binding(nil, "select-chapter", function ()
    local chapters = {}
    local default_item = mp.get_property_native("chapter")

    if default_item == nil then
        show_warning("No available chapters.")
        return
    end

    for i, chapter in ipairs(mp.get_property_native("chapter-list")) do
        chapters[i] = format_time(chapter.time) .. " " .. chapter.title
    end

    input.select({
        prompt = "Select a chapter:",
        items = chapters,
        default_item = default_item + 1,
        submit = function (index)
            mp.set_property("chapter", index - 1)
        end,
    })
end)
