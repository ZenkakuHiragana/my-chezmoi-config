require("gitsigns").setup({
    signs_staged_enable = true,
    on_attach = function(buf)
        local gs = require("gitsigns")
        local function map(key, action, desc)
            vim.keymap.set("n", key, action, { buffer = buf, desc = desc })
        end
        map("<leader>gh", gs.preview_hunk_inline, "変更箇所をその場で比較")
        local function jump(key, direction)
            return function()
                if vim.wo.diff then
                    vim.cmd.normal({ vim.v.count1 .. key, bang = true })
                else
                    gs.nav_hunk(direction, { target = "all" })
                end
            end
        end
        map("]c", jump("]c", "next"), "次の変更箇所")
        map("[c", jump("[c", "prev"), "前の変更箇所")
    end,
})
