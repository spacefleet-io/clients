-- Drives sf-select.lua's subtitle menu under the mocked mp runtime (mp_mock.lua)
-- for #25 "cannot turn subtitles off" (Orchard: ONE French subtitle track) and
-- prints one machine-readable line: RESULT {...}
-- Usage: <lua> sf_select_off_scenario.lua <path/to/sf-select.lua> <scenario>

local here = arg[0]:match("^(.*)[/\\]") or "."
package.path = here .. "/?.lua;" .. package.path
local M = require("mp_mock")

local select_path, scenario = arg[1], arg[2]
assert(select_path and scenario, "usage: sf_select_off_scenario.lua <sf-select.lua> <scenario>")

local result = { scenario = scenario }

local FRENCH = { id = 1, type = "sub", external = true, title = "French", lang = "fr" }
local ENGLISH = { id = 2, type = "sub", external = true, title = "English", lang = "en" }

-- A fresh copy of a track with its `selected` flag, as mpv's track-list reports it.
local function track(base, selected)
  local copy = {}
  for k, v in pairs(base) do copy[k] = v end
  copy.selected = selected
  return copy
end

-- sid as mpv reports it: the selected track id, or false when none is selected.
local function boot(tracks, sid)
  M.load(select_path, {
    ["track-list"] = tracks,
    sid = sid,
    ["secondary-sid"] = false,
  })
end

local function open_menu(binding)
  local before = #M.menus
  M.key_bindings[binding or "select-sid"].fn()
  local menu = M.menus[#M.menus]
  if #M.menus == before then return nil end
  return menu
end

local function describe_menu(menu)
  if not menu then return nil end
  return { items = menu.items, default_item = menu.default_item or 0, prompt = menu.prompt }
end

local function picks()
  local out = {}
  for _, c in ipairs(M.commands) do
    if c[1] == "script-message" and c[2] == "sf-track-picked" then
      out[#out + 1] = { c[3], c[4] }
    end
  end
  return out
end

local function sid_sets()
  local n = 0
  for _, set in ipairs(M.property_sets) do
    if set.name == "sid" then n = n + 1 end
  end
  return n
end

if scenario == "single-selected" then
  -- Orchard: one French subtitle, selected by default.
  boot({ track(FRENCH, true) }, 1)
  local menu = open_menu()
  result.menu = describe_menu(menu)
  menu.submit(1) -- the Off row
  result.sid = M.props.sid
  result.picks = picks()
elseif scenario == "single-off" then
  -- Subtitles off (off by default, or after Off): the Off row is current.
  boot({ track(FRENCH, false) }, false)
  local menu = open_menu()
  result.menu = describe_menu(menu)
elseif scenario == "off-then-track" then
  -- Off, then the track again: submitting the track turns it back on.
  boot({ track(FRENCH, false) }, false)
  local menu = open_menu()
  menu.submit(2)
  result.sid = M.props.sid
  result.picks = picks()
elseif scenario == "reselect-current" then
  -- Submitting the track that is already on keeps it on (it is not a toggle) and
  -- does not re-set sid, which would make mpv refresh-seek.
  boot({ track(FRENCH, true) }, 1)
  local menu = open_menu()
  menu.submit(2)
  result.sid = M.props.sid
  result.sidSets = sid_sets()
  result.picks = picks()
elseif scenario == "off-when-already-off" then
  boot({ track(FRENCH, false) }, false)
  local menu = open_menu()
  menu.submit(1)
  result.sidSets = sid_sets()
  result.picks = picks()
elseif scenario == "two-tracks" then
  boot({ track(FRENCH, false), track(ENGLISH, true) }, 2)
  local menu = open_menu()
  result.menu = describe_menu(menu)
  menu.submit(1)
  result.sid = M.props.sid
  result.picks = picks()
elseif scenario == "two-tracks-switch" then
  boot({ track(FRENCH, false), track(ENGLISH, true) }, 2)
  local menu = open_menu()
  menu.submit(2) -- French
  result.sid = M.props.sid
  result.picks = picks()
elseif scenario == "label-fr" then
  boot({ track(FRENCH, true) }, 1)
  M.script_message("sf-labels-json", M.json.encode({ subtitlesOff = "Aucun" }))
  result.menu = describe_menu(open_menu())
elseif scenario == "label-garbage" then
  boot({ track(FRENCH, true) }, 1)
  M.script_message("sf-labels-json", "{not json")
  M.script_message("sf-labels-json", M.json.encode({ subtitlesOff = "" }))
  result.menu = describe_menu(open_menu())
elseif scenario == "no-tracks" then
  boot({}, false)
  result.menu = describe_menu(open_menu())
  result.warned = #M.osd_messages
elseif scenario == "audio-keeps-toggle" then
  -- aid menu: no Off row, submitting the selected track still turns it off.
  boot({ { id = 1, type = "audio", selected = true, lang = "en", title = "English" } }, false)
  M.props.aid = 1
  local menu = open_menu("select-aid")
  result.menu = describe_menu(menu)
  menu.submit(1)
  result.aid = M.props.aid
  result.picks = picks()
elseif scenario == "prompts-default" or scenario == "prompts-fr" then
  -- The menus' prompts come from sf-labels-json in the UI language; English until it arrives.
  boot({ track(FRENCH, true), { id = 1, type = "audio", selected = true, lang = "en", title = "English" } }, 1)
  M.props.aid = 1
  if scenario == "prompts-fr" then
    M.script_message("sf-labels-json", M.json.encode({
      subtitlesOff = "Aucun",
      selectSubtitle = "Choisir des sous-titres :",
      selectAudioTrack = "Choisir une piste audio :",
      noVideoTracks = "Aucune piste vidéo disponible.",
    }))
    -- A later payload without the prompts (the online/offline re-send) keeps them.
    M.script_message("sf-labels-json", M.json.encode({ subtitlesOff = "Aucun", getMoreSubtitles = "", selectAudioTrack = "" }))
  end
  result.subPrompt = open_menu("select-sid").prompt
  result.audioPrompt = open_menu("select-aid").prompt
  M.props["vo-configured"] = true -- the warning reaches the OSD only with a video output
  open_menu("select-vid") -- no video track: the empty-state line instead of a menu
  result.osd = M.osd_messages
elseif scenario == "audio-during-reload" or scenario == "sub-during-reload" or scenario == "reload-ends-idle"
    or scenario == "audio-before-start-file" then
  -- PLAY-TRACK-13 (#5930, c002 run 65897): the button is clicked just after a quality
  -- reload (`loadfile … replace`) started, while track-list is empty.
  local audio = {
    { id = 1, type = "audio", selected = false, lang = "en", title = "English - Stereo" },
    { id = 2, type = "audio", selected = false, lang = "fr", title = "French - 5.1" },
    { id = 3, type = "audio", selected = true, lang = "es", title = "Spanish - Stereo" },
  }
  boot(audio, false)
  M.props.aid = 3
  M.props["vo-configured"] = true
  M.props["idle-active"] = false
  local binding = scenario == "sub-during-reload" and "select-sid" or "select-aid"
  if scenario == "audio-before-start-file" then
    -- #8060 (c042 run 98029): `loadfile` closed the old file, whose tracks are gone, and the click lands before
    -- mpv sends end-file / start-file for the new one (260 ms later on a loaded Mac).
    M.set_prop("track-list", {})
    M.props.aid = false
    result.menuDuringLoad = describe_menu(open_menu(binding))
    M.fire_event("end-file")
    M.fire_event("start-file")
  else
    M.fire_event("end-file")
    M.fire_event("start-file")
    M.set_prop("track-list", {})
    M.props.aid = false
    result.menuDuringLoad = describe_menu(open_menu(binding))
  end
  if scenario == "reload-ends-idle" then
    M.set_prop("idle-active", true)
  else
    M.set_prop("track-list", audio)
    M.props.aid = 3
    M.fire_event("file-loaded")
    -- The app adds the subtitle sidecars on file-loaded, before the file plays.
    mp.commandv("sub-add", "/tmp/fr.srt", "auto", "French", "fr")
    result.menuAtFileLoaded = #M.menus
    M.fire_event("playback-restart")
  end
  result.menu = describe_menu(M.menus[#M.menus])
  result.menus = #M.menus
  result.osd = M.osd_messages
  -- Once the file plays, the menu opens at the click again; a later seek's
  -- playback-restart opens nothing more.
  M.fire_event("playback-restart")
  result.menusAfterSeek = #M.menus
  result.immediate = open_menu(binding) ~= nil
elseif scenario == "pieces" or scenario == "pieces-new-file" or scenario == "pieces-garbage" or scenario == "pieces-just-added"
    or scenario == "pieces-off" then
  -- PLAY-TRACK-07: French is cut into pieces (PLAY-TRACK-10). sf.lua added its launch piece as id 1, English is id 2,
  -- and the app has since added French's current piece (id 3, shown) and the one ahead (id 4); its launch piece is
  -- kept until the app drops it.
  local french_piece = function (id, selected)
    return { id = id, type = "sub", external = true, title = "French", lang = "fr", selected = selected,
             ["external-filename"] = "/cache/fr-" .. id .. ".srt" }
  end
  local all = { french_piece(1, false), track(ENGLISH, false), french_piece(3, true), french_piece(4, false) }
  if scenario == "pieces-just-added" then
    boot({ french_piece(1, false), track(ENGLISH, false), french_piece(3, true) }, 3)
  elseif scenario == "pieces-off" then
    boot({ french_piece(1, false), track(ENGLISH, false), french_piece(3, false) }, false)
  else
    boot(all, 3)
  end
  local view = scenario == "pieces-garbage" and "{not json" or M.json.encode({
    files = { ["/cache/fr-1.srt"] = 1, ["/cache/fr-3.srt"] = 1, ["/cache/fr-4.srt"] = 1 },
  })
  M.script_message("sf-subtitle-pieces-json", view)
  if scenario == "pieces-just-added" then
    -- #8061 (c060 run 98029): the menu opens right after the sub-add of the piece ahead, before the app has read its id.
    M.set_prop("track-list", all)
  elseif scenario == "pieces-new-file" then
    M.fire_event("start-file")
    M.fire_event("file-loaded")
    M.fire_event("playback-restart")
  end
  local menu = open_menu()
  result.menu = describe_menu(menu)
  if scenario == "pieces" then
    menu.submit(2) -- French
    result.sid = M.props.sid
    result.sidSets = sid_sets()
    result.picks = picks()
  end
elseif scenario:sub(1, 8) == "quality-" then
  -- PLAY-TRACK-15: the rungs of an HLS master, whose picture sizes give other names than the stored qualities.
  local function rung(id, w, h, bitrate, selected)
    return { id = id, type = "video", selected = selected, ["demux-w"] = w, ["demux-h"] = h, ["hls-bitrate"] = bitrate }
  end
  boot({ rung(1, 1720, 720, 5000000, true), rung(2, 1280, 640, 5000000, false), rung(3, 860, 360, 800000, false) }, false)
  M.props.vid = 1
  local stored = M.json.encode({
    { bitrate = 800000, label = "360p" },
    { bitrate = 5000000, label = "1080p" },
    { bitrate = 5000000, label = "720p" },
  })
  if scenario ~= "quality-none" then M.script_message("sf-video-json", stored) end
  if scenario == "quality-cleared" then M.script_message("sf-video-json", "[]") end
  if scenario == "quality-garbage" then M.script_message("sf-video-json", "{not json") end
  if scenario == "quality-other-film" then
    M.set_prop("track-list", { rung(1, 1920, 1080, 6000000, true) })
  end
  result.menu = describe_menu(open_menu("select-vid"))
elseif scenario:sub(1, 6) == "early-" then
  -- PLAY-TRACK-14: an audio pick before MPV_TRACK_SWITCH_SAFE_SECONDS (1.25 s) on an HLS film, English playing.
  boot({
    { id = 1, type = "audio", selected = true, lang = "en", title = "English" },
    { id = 2, type = "audio", selected = false, lang = "fr", title = "French" },
  }, false)
  M.props.aid = 1
  M.props["time-pos"] = 0.4
  M.props["file-format"] = scenario == "early-local-file" and "matroska" or "hls"
  open_menu("select-aid").submit(2) -- French
  result.aidAtPick = M.props.aid
  result.menu = describe_menu(open_menu("select-aid")) -- what the menu shows while the pick waits
  if scenario == "early-back" then
    M.menus[#M.menus].submit(1) -- English again
  elseif scenario == "early-off" then
    M.menus[#M.menus].submit(2) -- the waiting French again: off, as on any selected row
  elseif scenario == "early-reload" then
    M.fire_event("start-file")
  end
  M.play(0.8)
  result.aidBeforeSafe = M.props.aid
  M.play(0.5)
  result.aid = M.props.aid
  M.play(1)
  result.aidSets = 0
  for _, set in ipairs(M.property_sets) do
    if set.name == "aid" then result.aidSets = result.aidSets + 1 end
  end
  result.picks = picks()
else
  error("unknown scenario " .. scenario)
end

print("RESULT " .. M.json.encode(result))
