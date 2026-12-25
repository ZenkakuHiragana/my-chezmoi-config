-- One list drives both the shortcut and the bilingual palette.
local items = {}
local function add(key, label, run)
  items[#items+1] = { key = key, label = label, run = run }
  if run then vim.keymap.set("n", key, run, { desc = label }) end
end
local function picker(name, opts)
  return function() require("telescope.builtin")[name](opts or {}) end
end
local function cmd(name) return function() vim.cmd(name) end end
add("<leader>f", "ファイル検索   Find files", picker("find_files", { previewer=false, path_display={"truncate"} }))
add("<leader>/", "本文を検索   Live grep", function()
  require("telescope.builtin").live_grep({
    layout_strategy = vim.o.columns < 120 and "vertical" or "horizontal",
    layout_config = { preview_cutoff = 0, width = 0.94, height = 0.92 },
  })
end)
add("<leader>b", "バッファ一覧   Buffers", picker("buffers", { previewer=false }))
add("<leader>e", "ファイルツリー   Explorer", function() Snacks.explorer() end)
add("<leader>s", "ファイル内シンボル   Symbols", picker("lsp_document_symbols"))
add("<leader>S", "プロジェクトのシンボル   Workspace", picker("lsp_dynamic_workspace_symbols"))
add("<leader>q", "検索結果を開く   Quickfix", cmd("copen"))
add("<leader>u", "編集履歴   Undo tree", cmd("packadd nvim.undotree | Undotree"))
add("<leader>h", "ジャンプ履歴   History", picker("jumplist"))
add("<leader>k", "キー割当を検索   Keymaps", picker("keymaps"))
add("<leader>gg", "Git 操作   LazyGit", function() Snacks.lazygit() end)
add("<leader>gd", "変更全体をレビュー   CodeDiff", cmd("CodeDiff"))
add("<leader>m", "標準のビルドを実行   Build", cmd("OverseerRun BUILD"))
add("<leader>t", "タスクの一覧と結果   Tasks", cmd("OverseerToggle"))
add("<C-o>", "前の場所に戻る   Go back")
add("<C-i>", "次の場所に進む   Go forward")
add("g;", "前の編集位置に戻る   Previous change")
add("gi", "最後の挿入位置に戻る   Resume insert")
add("]q", "次の検索結果   Next quickfix")
add("[q", "前の検索結果   Previous quickfix")
add("gd", "定義へ移動   Go to definition")
add("K", "説明を表示   Hover")
add("grr", "参照を一覧   References")
add("grn", "名前を変更   Rename")
add("gra", "修正候補   Code action")
add("]d", "次の診断   Next diagnostic")
add("[d", "前の診断   Previous diagnostic")
add("]m", "次の関数   Next method")
add("[m", "前の関数   Previous method")
add("<leader>j", "画面内ジャンプ   Flash")
add("<leader>gh", "行の変更を表示   Git preview hunk")
local function palette()
  local actions = require("telescope.actions")
  local state = require("telescope.actions.state")
  require("telescope.pickers").new({}, {
    prompt_title = "操作を検索 / Commands",
    finder = require("telescope.finders").new_table({
      results = items,
      entry_maker = function(item)
        local key = item.key:gsub("<leader>", "Space ")
        return { value=item, display=key .. "   " .. item.label, ordinal=item.label .. " " .. key }
      end,
    }),
    sorter = require("telescope.config").values.generic_sorter({}),
    attach_mappings = function(buf)
      actions.select_default:replace(function()
        local entry = state.get_selected_entry()
        actions.close(buf)
        if not entry then return end
        local item = entry.value
        vim.schedule(function()
          if item.run then item.run()
          elseif item.key == "<leader>gh" and vim.fn.maparg(item.key,"n") == "" then
            vim.notify("Git 管理中のファイルで使えます")
          else vim.api.nvim_feedkeys(vim.keycode(item.key), "mt", false) end
        end)
      end)
      return true
    end,
  }):find()
end
vim.keymap.set("n", "<leader><leader>", palette, { desc="操作を検索 / Commands" })
