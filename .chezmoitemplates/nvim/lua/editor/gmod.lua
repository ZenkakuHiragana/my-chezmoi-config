-- GMOD のアドオンは client と server で使える関数が違うので、LuaLS を側ごとに1つずつ動かす。
-- 両方で読まれるファイルには両方がつく。二重の答えは1つにまとめ、名前変更は両側の答えを合わせて行う。
local M = {}
local config_file = vim.fs.normalize("~/.config/gmod-luals/config.lua")
local other = { client = "server", server = "client" }
local defaults = {
  client = { {{ range .gmod.ignore.client }}{{ . | quote }}, {{ end }}},
  server = { {{ range .gmod.ignore.server }}{{ . | quote }}, {{ end }}},
}

local function key_of(path) return vim.fs.normalize(path):lower() end

-- アドオンのルート。GMOD のファイルでなければ nil。
function M.root(buf)
  if vim.fn.filereadable(config_file) == 0 then return end
  local root = vim.fs.normalize(vim.api.nvim_buf_get_name(buf)):match("^(.-)/lua/.+%.lua$")
  if not root then return end
  if root:find("/garrysmod/addons/[^/]+$") or vim.uv.fs_stat(root .. "/addon.json")
      or vim.uv.fs_stat(root .. "/lua/autorun") then
    return root
  end
end

local function ignored(root, path, realm)
  local list = defaults[realm]
  local file = io.open(root .. "/.luarc." .. realm .. ".json")
  if file then
    local ok, data = pcall(vim.json.decode, file:read("a"))
    file:close()
    list = ok and data["workspace.ignoreDir"] or list
  end
  local relative = key_of(path):sub(#key_of(root) + 2)
  for _, glob in ipairs(list) do
    local pattern = vim.glob.to_lpeg(glob:lower())
    local part = relative
    while part and part ~= "." do
      if pattern:match(part) then return true end
      part = part:match("^(.*)/[^/]*$")
    end
  end
  return false
end

local function realms(root, path)
  return vim.tbl_filter(function(realm) return not ignored(root, path, realm) end, { "client", "server" })
end

-- splashsweps などの .nvim.lua は自分で言語サーバーを起動する。読み込まれたときだけ、そちらに任せる。
local function has_own_config() return vim.fn.exists(":GLuaLsp") == 2 end

local function same(a, b)
  return a.message == b.message and vim.deep_equal(a.range, b.range)
end

-- 両側が同じ診断を出したら client 側だけに残す。片側だけの診断はそのまま出す。
local published = {}
local function publish(_, result, ctx)
  local realm = vim.lsp.get_client_by_id(ctx.client_id).name:match("gmod_(.+)")
  local sides = published[result.uri] or {}
  published[result.uri] = sides
  sides[realm] = { result = result, ctx = ctx }
  for side, item in pairs(sides) do
    local shown = item.result
    if side == "server" and sides.client then
      shown = vim.tbl_extend("force", shown, { diagnostics = vim.tbl_filter(function(d)
        return not vim.iter(sides.client.result.diagnostics):any(function(c) return same(c, d) end)
      end, shown.diagnostics) })
    end
    if vim.lsp.get_client_by_id(item.ctx.client_id) then
      vim.lsp.diagnostic.on_publish_diagnostics(nil, shown, item.ctx)
    end
  end
end

-- 補完は先に届いた側をそのまま出し、後から届いた側の同じ候補を落とす。
local answered = {}
local function merge_completion(client)
  local request = client.request
  client.request = function(self, method, params, handler, buf)
    if method ~= "textDocument/completion" or not handler then return request(self, method, params, handler, buf) end
    local id = vim.inspect({ params.textDocument.uri, params.position, vim.api.nvim_buf_get_changedtick(buf or 0) })
    return request(self, method, params, function(err, result, ctx, config)
      local items = result and (result.items or result) or {}
      if answered.id == id and answered.client ~= client.id then
        local rest = vim.tbl_filter(function(item) return not answered.seen[item.label .. ":" .. (item.kind or 0)] end, items)
        if result and result.items then result.items = rest else result = rest end
      else
        answered = { id = id, client = client.id, seen = {} }
        for _, item in ipairs(items) do answered.seen[item.label .. ":" .. (item.kind or 0)] = true end
      end
      return handler(err, result, ctx, config)
    end, buf)
  end
end

local function side_client(root, realm)
  local name = "gmod_" .. realm
  local config = vim.tbl_extend("force", vim.lsp.config[name], { root_dir = root })
  local id = vim.lsp.start(config, { attach = false })
  local client = id and vim.lsp.get_client_by_id(id)
  if client and vim.wait(10000, function() return client.initialized end, 20) then return client end
end

-- カーソル位置の名前について両側に尋ね、結果を合わせて渡す。片側専用のファイルからは、
-- 見つかった共有ファイルの位置を使って反対側に尋ねる。どちらかが失敗したら何も渡さない。
local function ask_both(buf, method, extra, each, done)
  local root = M.root(buf)
  local own = realms(root, vim.api.nvim_buf_get_name(buf))
  local found, order = {}, {}
  local function ask(realm, uri, position, next)
    local client = side_client(root, realm)
    if not client then return vim.notify("GMOD " .. realm .. " の LuaLS を起動できません", vim.log.levels.ERROR) end
    local params = vim.tbl_extend("force", { textDocument = { uri = uri }, position = position }, extra)
    client:request(method, params, function(err, result)
      if err then return vim.notify("GMOD " .. realm .. ": " .. err.message, vim.log.levels.ERROR) end
      local conflict = false
      each(result, function(place)
        local start = place.range.start
        local key = ("%s:%d:%d"):format(key_of(vim.uri_to_fname(place.uri)), start.line, start.character)
        if not found[key] then
          found[key] = place
          order[#order + 1] = place
        elseif not vim.deep_equal(found[key].range, place.range) or found[key].newText ~= place.newText then
          conflict = true
        end
      end)
      if conflict then return vim.notify("client と server の答えが食い違うので中止しました", vim.log.levels.ERROR) end
      next()
    end)
  end
  local here = vim.lsp.util.make_position_params(0, "utf-16")
  ask(own[1], here.textDocument.uri, here.position, function()
    if own[2] then
      return ask(own[2], here.textDocument.uri, here.position, function() done(order) end)
    end
    for _, place in ipairs(order) do
      if #realms(root, vim.uri_to_fname(place.uri)) == 2 then
        return ask(other[own[1]], place.uri, place.range.start, function() done(order) end)
      end
    end
    done(order)
  end)
end

local function rename()
  local buf = vim.api.nvim_get_current_buf()
  local position = vim.api.nvim_win_get_cursor(0)
  vim.ui.input({ prompt = "新しい名前: ", default = vim.fn.expand("<cword>") }, function(name)
    if not name or name == "" then return end
    vim.api.nvim_win_set_cursor(0, position)
    ask_both(buf, "textDocument/rename", { newName = name }, function(result, add)
      for uri, edits in pairs(result and result.changes or {}) do
        for _, edit in ipairs(edits) do add({ uri = uri, range = edit.range, newText = edit.newText }) end
      end
    end, function(places)
      local changes = {}
      for _, place in ipairs(places) do
        changes[place.uri] = changes[place.uri] or {}
        table.insert(changes[place.uri], { range = place.range, newText = place.newText })
      end
      vim.lsp.util.apply_workspace_edit({ changes = changes }, "utf-16")
      vim.notify(("%d 個のファイルの %d か所を変更しました（未保存）"):format(vim.tbl_count(changes), #places))
    end)
  end)
end

local function references()
  ask_both(0, "textDocument/references", { context = { includeDeclaration = true } }, function(result, add)
    for _, place in ipairs(result or {}) do add(place) end
  end, function(places)
    vim.fn.setqflist({}, " ", { title = "参照", items = vim.lsp.util.locations_to_items(places, "utf-16") })
    vim.cmd("copen")
  end)
end

local function definition()
  vim.lsp.buf.definition({ on_list = function(list)
    local seen = {}
    list.items = vim.tbl_filter(function(item)
      local key = ("%s:%d:%d"):format(key_of(item.filename), item.lnum, item.col)
      local first = not seen[key]
      seen[key] = true
      return first
    end, list.items)
    vim.fn.setqflist({}, " ", { title = list.title, items = list.items })
    vim.cmd(#list.items == 1 and "silent cfirst" or "copen")
  end })
end

function M.attach(client, buf)
  if not client.name:find("^gmod_") then return end
  local function map(key, action, desc) vim.keymap.set("n", key, action, { buffer = buf, desc = desc }) end
  map("gd", definition, "定義へ移動")
  map("<F12>", definition, "定義へ移動")
  map("grr", references, "参照を一覧")
  map("grn", rename, "名前を変更")
end

for _, realm in ipairs({ "client", "server" }) do
  vim.lsp.config("gmod_" .. realm, {
    cmd = { "lua-language-server", "--configpath=" .. config_file, "--gmod_realm=" .. realm },
    filetypes = { "lua" },
    init_options = { trustByClient = true },
    handlers = { ["textDocument/publishDiagnostics"] = publish },
    on_init = merge_completion,
    root_dir = function(buf, start)
      local root = M.root(buf)
      if root and not has_own_config() and not ignored(root, vim.api.nvim_buf_get_name(buf), realm) then start(root) end
    end,
  })
  vim.lsp.enable("gmod_" .. realm)
end

return M
