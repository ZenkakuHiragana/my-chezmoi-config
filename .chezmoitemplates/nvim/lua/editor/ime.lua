local ffi = require("ffi")
ffi.cdef[[
int GetGUIThreadInfo(unsigned long, void *);
int GetClassNameA(void *, char *, int);
void *ImmGetDefaultIMEWnd(void *);
intptr_t SendMessageTimeoutW(void *, unsigned int, uintptr_t, intptr_t, unsigned int, unsigned int, uintptr_t *);
]]
local user, imm = ffi.load("user32"), ffi.load("imm32")
local info = ffi.new("struct { uint32_t size, flags; void *active, *focus, *other[4]; int32_t rect[4]; }")
info.size = ffi.sizeof(info)
local name = ffi.new("char[128]")
local function is_class(h, expected)
  return h ~= nil and user.GetClassNameA(h, name, 128) > 0 and ffi.string(name) == expected
end
local function surface()
  if user.GetGUIThreadInfo(0, info) == 0 or not is_class(info.active, "noctty.win32.host") then return end
  if is_class(info.focus, "noctty.win32") then return info.focus end
end
local target = surface()
if target == nil then return end
local result = ffi.new("uintptr_t[1]")
local function off()
  if surface() ~= target then return "not focused" end
  local hwnd = imm.ImmGetDefaultIMEWnd(target)
  if hwnd == nil then return "no IME window" end
  -- WM_IME_CONTROL / IMC_SETOPENSTATUS(false); never broadcast or synthesize keys.
  if user.SendMessageTimeoutW(hwnd, 0x283, 0x006, 0, 0x0002, 8, result) == 0 then
    return "request failed"
  end
  return "request delivered"
end
local group = vim.api.nvim_create_augroup("NocttyIme", {clear=true})
-- Startup begins in Normal mode without a ModeChanged event.
vim.api.nvim_create_autocmd("VimEnter", {
  group = group,
  once = true,
  callback = function()
    if vim.fn.mode() == "n" then
      vim.g.ime_status = off()
    end
  end,
})
vim.api.nvim_create_autocmd("ModeChanged", {
  group = group,
  callback = function()
    local prev, next_mode = vim.v.event.old_mode, vim.v.event.new_mode
    if prev:match("^[iRc]") and (next_mode == "n" or next_mode:match("^ni[IRV]$")) then
      vim.g.ime_status = off()
    end
  end,
})
