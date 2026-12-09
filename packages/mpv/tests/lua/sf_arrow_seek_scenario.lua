-- Drives sf.lua under the mocked mp runtime (mp_mock.lua): the LEFT / RIGHT
-- keys seek inside mpv, so they must announce their target on `sf-osc-seek`
-- like the OSC seekbar (PLAY-END-01). Prints one line: RESULT {...}
--   * chained : three RIGHT presses before mpv lands step from the last
--               target and stop at the end; after the seek landed
--               (playback-restart) LEFT steps from time-pos again, never
--               below 0.
-- Usage: <lua> sf_arrow_seek_scenario.lua <path/to/sf.lua> <scenario>

local here = arg[0]:match("^(.*)[/\\]") or "."
package.path = here .. "/?.lua;" .. package.path
local M = require("mp_mock")

local sf_path, scenario = arg[1], arg[2]
assert(sf_path and scenario, "usage: sf_arrow_seek_scenario.lua <sf.lua> <scenario>")

local result = { scenario = scenario }

local function announced()
  local out = {}
  for _, c in ipairs(M.commands) do
    if c[1] == "script-message" and c[2] == "sf-osc-seek" then out[#out + 1] = c[3] end
  end
  return out
end

local function relative_seeks()
  local out = {}
  for _, c in ipairs(M.commands) do
    if c[1] == "seek" and c[3] == "relative" then out[#out + 1] = c[2] end
  end
  return out
end

local function press(name)
  print("[arrow-seek] press " .. name)
  M.key_bindings[name].fn()
end

M.load(sf_path, { path = "/media/episode-1.mkv", duration = 1200, ["time-pos"] = 1175, pause = false, speed = 1, ["track-list"] = {} })

if scenario == "chained" then
  press("sf-seek-forward-10")
  press("sf-seek-forward-10")
  press("sf-seek-forward-10")
  result.forward = announced()
  M.fire_event("playback-restart")
  M.set_prop("time-pos", 5)
  press("sf-seek-back-10")
  result.all = announced()
  result.relative = relative_seeks()
else
  error("unknown scenario " .. scenario)
end

print("RESULT " .. M.json.encode(result))
