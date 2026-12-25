vim.g.lexima_enable_newline_rules = 0
vim.g.lexima_enable_endwise_rules = 0
vim.g.lexima_enable_space_rules = 0
vim.g.lexima_map_escape = ""
vim.g.lexima_disable_on_nofile = 1
for _, char in ipairs({ "(", "[", "{" }) do
  vim.fn["lexima#add_rule"]({ char = char, at = [[\%#\k]] })
end
vim.fn["lexima#add_rule"]({ char = "(", at = [[%\%#]], filetype = "lua" })

for _, mode in ipairs({ "n", "x" }) do
  local visual = mode == "x"
  for key, op in pairs({ ["<M-j>"] = "move", ["<M-k>"] = "move", ["<M-J>"] = "copy", ["<M-K>"] = "copy" }) do
    local up = key:lower():find("k") ~= nil
    local address = visual and (up and "'<" or "'>") or "."
    local offset = up and (op == "move" and "-2" or "-1") or (op == "move" and "+1" or "")
    local cmd = (visual and "'<,'>" or "") .. op .. " " .. address .. offset
    vim.keymap.set(mode, key, (visual and "<Esc>" or "") .. "<Cmd>" .. cmd .. "<CR>" .. (visual and "gv" or ""),
      { desc = (up and "上に" or "下に") .. (op == "move" and "移動" or "複製") })
  end
end
require("flash").setup({ modes = { char = { enabled = false } } })
vim.keymap.set("n", "<leader>j", function()
  require("flash").jump({ search = { multi_window = false }, label = { style = "inline", before = true, after = false } })
end, { desc = "画面内の文字へ移動" })

-- 2fwysia" のような並びをマクロで実行すると、前の移動の回数が囲み操作に混ざって文字が壊れるのを防ぐ。
vim.api.nvim_create_autocmd("VimEnter", { once = true, callback = function()
  for _, key in ipairs({ "ys", "yss", "yS", "ySS" }) do
    local map = vim.fn.maparg(key, "n", false, true)
    if map.rhs and map.rhs:find("nvim-surround", 1, true) then
      vim.keymap.set("n", key, "<Ignore>" .. map.rhs, { desc = map.desc })
    end
  end
end })
