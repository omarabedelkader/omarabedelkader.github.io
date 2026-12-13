-- Isolate complete Latin phrases, rather than reversing their word order in RTL.
local function has_arabic(text)
  for _, code in utf8.codes(text) do
    if (code >= 0x620 and code <= 0x65f) or (code >= 0x670 and code <= 0x6d3) then
      return true
    end
  end
  return false
end

function Inlines(inlines)
  local expanded = pandoc.List()
  for _, inline in ipairs(inlines) do
    if inline.t == "Str" then
      local chunk, arabic = "", nil
      for _, code in utf8.codes(inline.text) do
        local is_arabic = code >= 0x600 and code <= 0x6ff
        if arabic ~= nil and arabic ~= is_arabic then
          expanded:insert(pandoc.Str(chunk))
          chunk = ""
        end
        chunk, arabic = chunk .. utf8.char(code), is_arabic
      end
      if chunk ~= "" then expanded:insert(pandoc.Str(chunk)) end
    else
      expanded:insert(inline)
    end
  end
  local result, run = pandoc.List(), pandoc.List()
  -- Sentence punctuation at the edges of a Latin phrase belongs to the Arabic
  -- sentence: inside \textenglish it would land on the wrong side ("Pharo." shown
  -- as ".Pharo" read right to left). A bracket stays inside when it is matched there.
  local function split_edges()
    local text = ""
    for _, inline in ipairs(run) do
      if inline.t == "Str" then text = text .. inline.text end
    end
    local opens = select(2, text:gsub("%(", ""))
    local closes = select(2, text:gsub("%)", ""))
    local after = ""
    local last = run[#run].text
    while true do
      local char = last:sub(-1)
      if char:match("[%.,:;!%?]") or (char == ")" and closes > opens) then
        if char == ")" then closes = closes - 1 end
        after, last = char .. after, last:sub(1, -2)
      else
        break
      end
    end
    run[#run] = pandoc.Str(last)
    local before = ""
    local first = run[1].text
    while first:sub(1, 1) == "(" and opens > closes do
      before, first, opens = before .. "(", first:sub(2), opens - 1
    end
    run[1] = pandoc.Str(first)
    return before, after
  end
  local function flush()
    if #run == 0 then return end
    local trailing = nil
    if run[#run].t == "Space" then
      trailing = pandoc.Space()
      run:remove(#run)
    end
    if #run > 0 then
      local before, after = split_edges()
      if before ~= "" then result:insert(pandoc.Str(before)) end
      local latex = pandoc.write(pandoc.Pandoc({pandoc.Plain(run)}), "latex")
      result:insert(pandoc.RawInline("latex", "\\textenglish{" .. latex .. "}"))
      if after ~= "" then result:insert(pandoc.Str(after)) end
    end
    if trailing then result:insert(trailing) end
    run = pandoc.List()
  end
  for _, inline in ipairs(expanded) do
    if inline.t == "Str" and inline.text:match("[A-Za-z0-9]") and not inline.text:match("[\216-\219]") then
      run:insert(inline)
    elseif inline.t == "Space" and #run > 0 then
      run:insert(inline)
    else
      flush()
      result:insert(inline)
    end
  end
  flush()
  return result
end

-- Publication paragraphs stay in their original language and reading direction.
function BulletList(list)
  local text = pandoc.write(pandoc.Pandoc({list}), "latex")
  -- Before inline conversion, date spans distinguish the short CV's mixed tables.
  local first = list.content[1] and list.content[1][1]
  if first and first.content[1] and first.content[1].t == "Span" then return nil end
  if text:match("[A-Za-z]") and not has_arabic(text) then
    -- The heading indent is on the right in RTL, so left-to-right bullets would
    -- hang past the left margin: give this list its own left indent.
    return {pandoc.RawBlock("latex", "\\begin{otherlanguage}{english}\\setlist[itemize,1]{leftmargin=1.3em}"), list,
      pandoc.RawBlock("latex", "\\end{otherlanguage}")}
  end
end
