-- 導入済みのものは飛ばされる。
require("nvim-treesitter").install({
  "bash", "c", "cmake", "cpp", "diff", "hlsl", "html", "javascript", "jsdoc", "json", "json5", "lua", "luadoc",
  "markdown", "markdown_inline", "python", "query", "regex", "rust", "toml", "tsx", "typescript", "vim", "vimdoc",
  "xml", "yaml",
})

require("nvim-treesitter-textobjects").setup({ select = { lookahead = false } })
vim.api.nvim_create_autocmd("FileType", {
  callback = function(ev)
    if vim.bo[ev.buf].buftype ~= "" then return end
    local lang = vim.treesitter.language.get_lang(ev.match)
    if not lang or not vim.treesitter.language.add(lang) then return end
    vim.treesitter.start(ev.buf, lang)
    if not vim.treesitter.query.get(lang, "textobjects") then return end
    local select = require("nvim-treesitter-textobjects.select")
    local move = require("nvim-treesitter-textobjects.move")
    for key, query in pairs({ ia = "@parameter.inner", aa = "@parameter.outer" }) do
      vim.keymap.set({ "o", "x" }, key, function()
        select.select_textobject(query, "textobjects")
      end, { buffer = ev.buf, desc = key == "ia" and "引数の中身" or "区切りを含む引数" })
    end
    for key, jump in pairs({ ["]m"] = move.goto_next_start, ["[m"] = move.goto_previous_start }) do
      vim.keymap.set("n", key, function()
        jump("@function.outer", "textobjects")
      end, { buffer = ev.buf, desc = key == "]m" and "次の関数" or "前の関数" })
    end
  end,
})
