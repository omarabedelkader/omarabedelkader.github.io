-- Keep Markdown and the website unchanged; indent the PDF's heading tree.

-- Use matching vector icons in PDFs, where the text fonts lack emoji glyphs.
function Str(inline)
  if not FORMAT:match("latex") then return nil end
  local icons = { ["🎓"] = "graduation-cap", ["💻"] = "laptop", ["👥"] = "users" }
  for emoji, icon in pairs(icons) do
    local before, after = inline.text:match("^(.-)" .. emoji .. "(.*)$")
    if before then
      local result = pandoc.List()
      if before ~= "" then result:insert(pandoc.Str(before)) end
      result:insert(pandoc.RawInline("latex", "\\texorpdfstring{\\icon{\\faIcon{" .. icon .. "}}}{}"))
      if after ~= "" then result:insert(pandoc.Str(after)) end
      return result
    end
  end
end

-- Matching English/French section labels share the CV's blue Font Awesome icons.
local section_icons = {}
for _, group in ipairs({
  {"user", "About Me", "نبذة عني", "À propos"},
  {"book-open", "Publications", "المنشورات العلمية"},
  {"users-cog", "Services", "الأنشطة المهنية", "Professional Activities", "Activités professionnelles"},
  {"chalkboard-teacher", "Teaching", "التدريس", "Enseignement"},
  {"code", "Software", "البرمجيات", "Logiciels"},
  {"user-graduate", "Students", "الإشراف على الطلاب", "Étudiants", "Supervision", "Encadrement"},
  {"microphone", "Public Talks", "المحاضرات العامة", "Présentations publiques", "Talks", "المحاضرات", "Présentations"},
  {"briefcase", "Professional Experience", "الخبرة المهنية", "Expériences professionnelles"},
  {"graduation-cap", "Education", "التعليم", "Éducation", "Formation"},
  {"hands-helping", "Volunteering", "التطوع", "Bénévolat"},
  {"hiking", "Hobbies", "الهوايات", "Loisirs"},
  {"language", "Languages", "اللغات", "Langues"},
  {"chart-bar", "Key figures", "أرقام رئيسية", "Chiffres clés"},
  {"trophy", "Awards", "الجوائز", "Distinctions"},
  {"hand-holding-usd", "Funding", "التمويل", "Financements"},
  {"address-book", "References", "المراجع", "Références"},
}) do
  for index = 2, #group do section_icons[group[index]] = group[1] end
end

-- Inside the table, a bare `&` starts a new column, even in a link's address
-- (`...watch?v=x&list=y`). `\&` there still gives `&` in the PDF link.
local function escape_link_ampersands(latex)
  local function escape(target)
    return (target:gsub("\\?&", "\\&"))
  end
  latex = latex:gsub("\\href(%b{})", function(target) return "\\href" .. escape(target) end)
  latex = latex:gsub("\\url(%b{})", function(target) return "\\url" .. escape(target) end)
  return latex
end

-- A list whose items start with a `[date]{.cvdate}` span is a list of dated rows
-- (the one-page CV): lay it out as a date column and a text column.
local function dated_rows(list)
  local rows = {}
  local month_dates = false
  for _, item in ipairs(list.content) do
    local first = item[1]
    if not first or (first.t ~= "Plain" and first.t ~= "Para") then return nil end
    local inlines = first.content
    local span = inlines[1]
    if not span or span.t ~= "Span" or not span.classes:includes("cvdate") then return nil end
    local rest = pandoc.List()
    for i = 2, #inlines do rest:insert(inlines[i]) end
    while #rest > 0 and (rest[1].t == "Space" or rest[1].t == "SoftBreak") do rest:remove(1) end
    local date = pandoc.write(pandoc.Pandoc({pandoc.Plain(span.content)}), "latex")
    if date:match("%d%d/%d%d%d%d") then month_dates = true end
    local text = escape_link_ampersands(pandoc.write(pandoc.Pandoc({pandoc.Plain(rest)}), "latex"))
    -- Original-language citations need LTR paragraphs even inside RTL dated rows.
    if text:match("\\textenglish{") and not text:match("[\216-\219]") then
      text = "\\begin{LTR}\\raggedright " .. text .. "\\end{LTR}"
    end
    rows[#rows + 1] = "\\mbox{" .. date .. "} & " .. text .. " \\\\"
  end
  if #rows == 0 then return nil end
  local width = month_dates and "\\setlength{\\cvdatewidth}{3.65cm}\n" or ""
  return pandoc.RawBlock("latex", "\\begingroup\n" .. width .. "\\begin{cvdated}\n" .. table.concat(rows, "\n") .. "\n\\end{cvdated}\n\\endgroup")
end

function Pandoc(doc)
  if not FORMAT:match("latex") then
    return doc
  end

  local blocks = pandoc.List()
  local levels = {}

  local function close_to(level)
    while #levels > 0 and levels[#levels] >= level do
      blocks:insert(pandoc.RawBlock("latex", "\\end{cvindent}"))
      table.remove(levels)
    end
  end

  for index, block in ipairs(doc.blocks) do
    if block.t == "Header" then
      close_to(block.level)
      if block.level == 2 then
        local label = pandoc.utils.stringify(block.content):gsub(" ", " "):match("^%s*(.-)%s*$")
        local icon = section_icons[label] or section_icons[label:gsub("%s+%b()$", "")]
        if icon then
          local mark = pandoc.RawInline("latex", "\\cvsectionicon{" .. icon .. "}")
          if pandoc.utils.stringify(doc.meta.lang) == "ar" then
            -- First in RTL puts the icon on the visual right, as in the other CVs.
            block.content:insert(1, mark)
          else
            block.content:insert(mark)
          end
        end
      end
      blocks:insert(block)
      blocks:insert(pandoc.RawBlock("latex", "\\begin{cvindent}"))
      levels[#levels + 1] = block.level
    elseif block.t == "HorizontalRule" then
      -- Section separators belong to the page margin, not the last subsection.
      close_to(0)
      local previous = doc.blocks[index - 1]
      if previous and previous.t == "RawBlock" and previous.text:match("\\cvinterests{") then
        -- Match the header's padding without the center environment's extra space.
        blocks:insert(pandoc.RawBlock("latex",
          "\\par\\vspace{0.35em}\\hrule height 0.5pt\\relax\\vspace{0.35em}"))
      else
        blocks:insert(pandoc.RawBlock("latex",
          "\\begin{center}\\rule{\\linewidth}{0.5pt}\\end{center}"))
      end
    elseif block.t == "BulletList" and dated_rows(block) then
      blocks:insert(dated_rows(block))
    elseif block.t == "BulletList" and #levels > 0 and levels[#levels] <= 2 then
      -- A list straight under a section title (no `###` group) steps in once more,
      -- so every section shows the same staircase.
      blocks:insert(pandoc.RawBlock("latex", "\\begin{cvindent}"))
      blocks:insert(block)
      blocks:insert(pandoc.RawBlock("latex", "\\end{cvindent}"))
    else
      blocks:insert(block)
    end
  end

  close_to(0)
  doc.blocks = blocks
  return doc
end
