vim.g.mapleader = " "
vim.o.number = true
vim.o.signcolumn = "yes"
vim.o.inccommand = "split"
vim.o.ignorecase = true
vim.o.smartcase = true
vim.o.completeopt = "menu,menuone,noselect"
vim.o.timeoutlen = 500
vim.o.exrc = true
vim.opt.helplang = { "ja", "en" }
vim.opt.spelllang = { "en", "cjk" }
vim.filetype.add({ extension = { hlsl = "hlsl" } })
vim.api.nvim_create_autocmd("FocusGained", { command = "checktime" })

-- git の出力を UTF-8 に固定する。
vim.env.LANG = "en_US.UTF-8"
vim.env.GIT_EDITOR = "nvim"

if vim.fn.has("win32") == 1 then
  vim.env.CC = "gcc" -- Tree-sitter パーサーのビルド用。cl.exe は PATH にない。
  vim.o.shell = "pwsh.exe"
  vim.o.shellcmdflag = "-NoLogo -ExecutionPolicy RemoteSigned -Command "
    .. "[Console]::InputEncoding=[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;"
  vim.o.shellredir = "2>&1 | Out-File -Encoding UTF8 %s"
  vim.o.shellpipe = "2>&1 | Out-File -Encoding UTF8 %s"
  vim.o.shellquote = ""
  vim.o.shellxquote = ""
end

-- SSH 先では "+y を手元の端末へ送る。端末からの読み取りは待たされるので、"+p は Vim 内の内容を貼る。
if vim.fn.has("win32") == 0 or vim.env.SSH_CONNECTION then
  local osc52 = require("vim.ui.clipboard.osc52")
  local function paste() return { vim.fn.getreg("", 1, true), vim.fn.getregtype("") } end
  vim.g.clipboard = {
    name = "osc52",
    copy = { ["+"] = osc52.copy("+"), ["*"] = osc52.copy("*") },
    paste = { ["+"] = paste, ["*"] = paste },
  }
end
