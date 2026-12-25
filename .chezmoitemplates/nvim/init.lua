require("editor.options")

-- 更新は :lua vim.pack.update()。版は nvim-pack-lock.json に記録される。
local function gh(repo) return "https://github.com/" .. repo end
vim.pack.add({
  gh("Mofiqul/vscode.nvim"),
  gh("vim-jp/nvimdoc-ja"),
  gh("nvim-lua/plenary.nvim"),
  gh("nvim-telescope/telescope.nvim"),
  gh("folke/snacks.nvim"),
  gh("folke/which-key.nvim"),
  gh("folke/flash.nvim"),
  gh("cohama/lexima.vim"),
  gh("kylechui/nvim-surround"),
  gh("stevearc/quicker.nvim"),
  gh("lewis6991/gitsigns.nvim"),
  gh("esmuellert/codediff.nvim"),
  gh("stevearc/overseer.nvim"),
  { src = gh("nvim-treesitter/nvim-treesitter"), version = "main" },
  { src = gh("nvim-treesitter/nvim-treesitter-textobjects"), version = "main" },
  gh("neovim/nvim-lspconfig"),
  gh("mason-org/mason.nvim"),
  gh("b0o/SchemaStore.nvim"),
}, { confirm = false })

local transparent = { bg = "NONE" }
require("vscode").setup({
  transparent = true,
  group_overrides = {
    NormalFloat = transparent, FloatBorder = transparent, FloatTitle = transparent, FloatFooter = transparent,
  },
})
vim.cmd.colorscheme("vscode")
require("snacks").setup({ explorer = { enabled = true, replace_netrw = false }, picker = { enabled = true } })
require("which-key").setup({ delay = 300 })
require("overseer").setup()

-- 他のプログラムが裏で起動した Neovim は、入力中の IME に触らない。
local ui = vim.api.nvim_list_uis()[1]
if vim.fn.has("win32") == 1 and not vim.env.SSH_CONNECTION and ui and ui.stdout_tty then
  require("editor.ime")
end
require("editor.syntax")
require("editor.edit")
require("editor.git")
require("editor.quicker")
require("editor.lsp")
require("editor.actions")
