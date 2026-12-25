require("mason").setup()
local gmod = require("editor.gmod")

vim.lsp.config("clangd", {
  cmd = {
    "clangd", "--background-index", "--clang-tidy", "--header-insertion=iwyu", "--completion-style=detailed",
    "--fallback-style=llvm", "--query-driver=*c++*", "--enable-config",
  },
})
vim.lsp.config("jsonls", {
  settings = { json = { schemas = require("schemastore").json.schemas(), validate = { enable = true } } },
})

vim.lsp.config("toml", {
  cmd = { "taplo", "lsp", "stdio" }, filetypes = { "toml" }, root_markers = { ".taplo.toml", "taplo.toml", ".git" },
})

vim.lsp.config("lua_ls", {
  root_dir = function(buf, start)
    if not gmod.root(buf) then start(vim.fs.root(buf, { ".luarc.json", ".luarc.jsonc", "stylua.toml", ".git" })) end
  end,
  settings = { Lua = { runtime = { version = "LuaJIT" }, workspace = { library = { vim.env.VIMRUNTIME .. "/lua" } } } },
})

vim.lsp.enable({
  "clangd", "hlsl", "jsonls", "lua_ls", "marksman", "neocmake", "rust_analyzer", "toml",
  "vtsls", "yamlls",
})

vim.diagnostic.config({ virtual_text = true, severity_sort = true })
vim.api.nvim_create_autocmd("LspAttach", { callback = function(ev)
  local client = assert(vim.lsp.get_client_by_id(ev.data.client_id))
  if client:supports_method("textDocument/completion", ev.buf) then
    vim.lsp.completion.enable(true, client.id, ev.buf, { autotrigger = true })
    vim.keymap.set("i", "<C-Space>", vim.lsp.completion.get, { buffer = ev.buf, desc = "補完候補" })
  end
  for _, key in ipairs({ "gd", "<F12>" }) do
    vim.keymap.set("n", key, vim.lsp.buf.definition, { buffer = ev.buf, desc = "定義へ移動" })
  end
  gmod.attach(client, ev.buf)
end })
