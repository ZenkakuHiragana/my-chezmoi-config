local quicker = require("quicker")
quicker.setup({
  edit = { autosave = false },
  keys = {
    { "+", function()
      quicker.expand({ before = 1, after = 1, add_to_existing = true })
    end, desc = "一致箇所の前後を1行ずつ広げる" },
    { "-", function() quicker.collapse() end, desc = "前後の文脈を畳む" },
  },
})
