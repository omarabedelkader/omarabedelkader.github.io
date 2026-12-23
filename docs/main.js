/* main.js
   - Turns each H2 (##) into a tab
   - Adds search (titles + content), results list, and <mark> highlighting
   - Keyboard nav: ArrowLeft/ArrowRight/Home/End + Enter/Space to activate
*/

(function () {
  const searchAssetBase = new URL(".", document.currentScript.src);
  function slugify(text) {
    return String(text)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-");
  }

  function uniqueId(base, used) {
    let id = base;
    let i = 2;
    while (used.has(id)) {
      id = `${base}-${i++}`;
    }
    used.add(id);
    return id;
  }

  function createEl(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("aria-")) el.setAttribute(k, v);
      else if (k === "role") el.setAttribute("role", v);
      else el[k] = v;
    }
    for (const c of children) el.append(c);
    return el;
  }
  
  function clearMarks(root) {
    const marks = root.querySelectorAll("mark.search-hit");
    for (const m of marks) {
      m.replaceWith(document.createTextNode(m.textContent || ""));
    }
    root.normalize();
  }

  function highlightInElement(root, query) {
    if (!query) return;
    const q = query.toLowerCase();

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          const p = node.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          const tag = p.tagName;
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return NodeFilter.FILTER_REJECT;
          // Avoid highlighting inside existing mark tags
          if (p.closest("mark.search-hit")) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    const toProcess = [];
    while (walker.nextNode()) toProcess.push(walker.currentNode);

    for (const textNode of toProcess) {
      const text = textNode.nodeValue;
      const lower = text.toLowerCase();
      let idx = lower.indexOf(q);
      if (idx === -1) continue;

      const frag = document.createDocumentFragment();
      let lastIndex = 0;

      while (idx !== -1) {
        const before = text.slice(lastIndex, idx);
        if (before) frag.append(document.createTextNode(before));

        const match = text.slice(idx, idx + query.length);
        frag.append(createEl("mark", { class: "search-hit" }, [document.createTextNode(match)]));

        lastIndex = idx + query.length;
        idx = lower.indexOf(q, lastIndex);
      }

      const after = text.slice(lastIndex);
      if (after) frag.append(document.createTextNode(after));

      textNode.replaceWith(frag);
    }
  }

  function setPublicationGroupOpen(toggle, body, open) {
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    body.setAttribute("aria-hidden", open ? "false" : "true");

    if (open) {
      window.clearTimeout(body.publicationCloseTimer);
      body.hidden = false;
      if ("inert" in body) body.inert = false;
      window.requestAnimationFrame(() => {
        body.classList.add("is-open");
      });
      return;
    }

    body.classList.remove("is-open");
    if ("inert" in body) body.inert = true;
    window.clearTimeout(body.publicationCloseTimer);
    body.publicationCloseTimer = window.setTimeout(() => {
      if (toggle.getAttribute("aria-expanded") === "false") {
        body.hidden = true;
      }
    }, 190);
  }

  function openMatchingPublicationGroups(panel, query) {
    const q = query.toLowerCase();
    const groups = Array.from(panel.querySelectorAll(".publication-group, .service-group"));
    groups.forEach((group) => {
      const toggle = group.querySelector(".publication-toggle");
      const body = group.querySelector(".publication-list");
      if (!toggle || !body) return;

      const groupText = `${toggle.textContent || ""} ${body.textContent || ""}`.toLowerCase();
      if (groupText.includes(q)) setPublicationGroupOpen(toggle, body, true);
    });
    revealMatchingServiceFace(panel, query);
  }

  function enhanceProfileInterests(header) {
    const paragraphs = Array.from(header.querySelectorAll("p"));
    const interests = paragraphs.find((paragraph) => {
      const text = (paragraph.textContent || "").trim();
      const normalized = text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[’‘`]/g, "'")
        .replace(/\s+/g, " ");
      return /^(interests|interets|centres d['.]?interet)\s*:/i.test(normalized);
    });
    if (!interests || interests.dataset.profileInterestsEnhanced === "true") return interests || null;

    const text = (interests.textContent || "").replace(/\s+/g, " ").trim();
    const separator = text.indexOf(":");
    if (separator === -1) return interests;

    const labelText = text.slice(0, separator).trim();
    const tags = text
      .slice(separator + 1)
      .split(/[·•,]/)
      .map((tag) => tag.trim())
      .filter(Boolean);
    if (tags.length === 0) return interests;

    interests.dataset.profileInterestsEnhanced = "true";
    interests.classList.add("profile-interests");
    interests.replaceChildren();

    const label = createEl("span", {
      class: "profile-interests-label",
      textContent: `${labelText}:`
    });
    const tagList = createEl("span", { class: "profile-interests-tags" });
    tags.forEach((tag) => {
      tagList.append(createEl("span", { class: "profile-interest-tag", textContent: tag }));
    });
    interests.append(label, tagList);
    return interests;
  }

  function trimInlineContent(element) {
    while (element.firstChild && element.firstChild.nodeType === Node.TEXT_NODE && !element.firstChild.nodeValue.trim()) {
      element.firstChild.remove();
    }
    while (element.lastChild && element.lastChild.nodeType === Node.TEXT_NODE && !element.lastChild.nodeValue.trim()) {
      element.lastChild.remove();
    }
    if (element.firstChild && element.firstChild.nodeType === Node.TEXT_NODE) {
      element.firstChild.nodeValue = element.firstChild.nodeValue.replace(/^\s+/, "");
    }
    if (element.lastChild && element.lastChild.nodeType === Node.TEXT_NODE) {
      element.lastChild.nodeValue = element.lastChild.nodeValue.replace(/\s+$/, "");
    }
  }

  function enhanceProfileCurrent(header) {
    const paragraphs = Array.from(header.querySelectorAll("p"));
    const current = paragraphs.find((paragraph) => {
      const text = (paragraph.textContent || "").trim();
      return /^(current|actuel|actuels|en cours)\s*:/i.test(text);
    });
    if (!current || current.dataset.profileCurrentEnhanced === "true") return current || null;

    const text = (current.textContent || "").replace(/\s+/g, " ").trim();
    const separator = text.indexOf(":");
    if (separator === -1) return current;

    const labelText = text.slice(0, separator).trim();
    const labelNode = Array.from(current.children).find((child) =>
      child.tagName === "STRONG" && (child.textContent || "").includes(":")
    );
    const content = createEl("span", { class: "profile-current-items" });

    if (labelNode) {
      let node = labelNode.nextSibling;
      while (node) {
        const next = node.nextSibling;
        content.append(node);
        node = next;
      }
    } else {
      content.textContent = text.slice(separator + 1).trim();
    }
    trimInlineContent(content);
    if (!content.textContent.trim()) return current;

    current.dataset.profileCurrentEnhanced = "true";
    current.classList.add("profile-interests", "profile-current");
    current.replaceChildren();

    const label = createEl("span", {
      class: "profile-interests-label profile-current-label",
      textContent: `${labelText}:`
    });
    current.append(label, content);
    return current;
  }

  function addGroupBulkToggle(panel, groups, labels) {
    if (groups.length === 0) return;

    const firstGroup = groups[0];
    const existingFilter = firstGroup.previousElementSibling?.classList.contains("publication-filter")
      ? firstGroup.previousElementSibling
      : null;
    const bulkActions = createEl("span", { class: "publication-bulk-actions" });
    const bulkToggle = createEl("button", {
      class: "publication-bulk-button publication-bulk-toggle",
      type: "button",
      "aria-label": labels.open,
      "aria-pressed": "false",
      title: labels.open
    });
    const bulkIcon = createEl("span", {
      class: "publication-bulk-icon publication-bulk-icon-expand",
      "aria-hidden": "true"
    });
    bulkToggle.append(bulkIcon);
    bulkActions.append(bulkToggle);
    if (existingFilter) {
      existingFilter.append(bulkActions);
    } else {
      const toolbar = createEl("div", { class: "section-bulk-toolbar" });
      toolbar.append(bulkActions);
      panel.insertBefore(toolbar, firstGroup);
    }

    const visibleGroups = () => groups.filter((group) => !group.hidden);

    const refreshBulkToggle = () => {
      const visible = visibleGroups();
      const allOpen = visible.length > 0 && visible.every((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        return toggleButton && toggleButton.getAttribute("aria-expanded") === "true";
      });
      const labelText = allOpen ? labels.close : labels.open;
      bulkToggle.setAttribute("aria-pressed", allOpen ? "true" : "false");
      bulkToggle.setAttribute("aria-label", labelText);
      bulkToggle.title = labelText;
      bulkToggle.disabled = visible.length === 0;
      bulkIcon.className = `publication-bulk-icon ${allOpen ? "publication-bulk-icon-collapse" : "publication-bulk-icon-expand"}`;
    };

    const setAllOpen = (open) => {
      visibleGroups().forEach((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        const body = group.querySelector(".publication-list");
        if (toggleButton && body) setPublicationGroupOpen(toggleButton, body, open);
      });
      refreshBulkToggle();
    };

    bulkToggle.addEventListener("click", () => {
      const shouldOpen = bulkToggle.getAttribute("aria-pressed") !== "true";
      setAllOpen(shouldOpen);
    });
    groups.forEach((group) => {
      const toggleButton = group.querySelector(".publication-toggle");
      if (toggleButton) {
        toggleButton.addEventListener("click", () => window.setTimeout(refreshBulkToggle, 210));
      }
    });
    panel.addEventListener("groups-visibility-change", refreshBulkToggle);

    refreshBulkToggle();
  }

  function addCurrentBadge(item, isFrench) {
    if (item.querySelector(".service-current-badge")) return;
    item.append(" ", createEl("span", {
      class: "service-current-badge",
      textContent: isFrench ? "Actuel" : "Current"
    }));
  }

  function setMarkedCurrentItem(item, datasetKey, currentClass, isFrench) {
    item.dataset[datasetKey] = "true";
    item.classList.add(currentClass);
    addCurrentBadge(item, isFrench);
  }

  function addCurrentItemFilter(panel, groups, isFrench, options) {
    const currentItems = Array.from(panel.querySelectorAll("li"))
      .filter((item) => item.dataset[options.datasetKey] === "true");
    if (currentItems.length === 0 || groups.length === 0) return;

    const control = createEl("div", { class: `publication-filter ${options.filterClass || ""}`.trim() });
    const label = createEl("span", {
      class: "publication-filter-label",
      textContent: isFrench ? "Filtrer" : "Filter"
    });
    const toggle = createEl("button", {
      class: "publication-filter-toggle",
      type: "button",
      role: "switch",
      "aria-checked": "false"
    });
    const switchTrack = createEl("span", {
      class: "publication-filter-track",
      "aria-hidden": "true"
    });
    const switchText = createEl("span", {
      class: "publication-filter-text",
      textContent: options.switchText
    });
    const count = createEl("span", {
      class: "publication-filter-count",
      textContent: ""
    });

    toggle.append(switchTrack, switchText);
    control.append(label, toggle, count);
    panel.insertBefore(control, groups[0]);

    const update = () => {
      const currentOnly = toggle.getAttribute("aria-checked") === "true";
      let visibleTotal = 0;

      groups.forEach((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        const body = group.querySelector(".publication-list");
        const items = Array.from(group.querySelectorAll("li"));
        let visibleInGroup = 0;

        items.forEach((item) => {
          const show = !currentOnly || item.dataset[options.datasetKey] === "true";
          item.hidden = !show;
          if (show) visibleInGroup += 1;
        });

        group.hidden = currentOnly && visibleInGroup === 0;
        visibleTotal += visibleInGroup;

        const meta = group.querySelector(".publication-toggle-meta");
        if (meta) meta.textContent = options.countLabel(visibleInGroup);

        if (currentOnly && visibleInGroup > 0 && toggleButton && body) {
          setPublicationGroupOpen(toggleButton, body, true);
        }
      });

      count.textContent = currentOnly ? options.countText(visibleTotal) : "";
      panel.classList.toggle(options.panelClass, currentOnly);
      panel.dispatchEvent(new CustomEvent("groups-visibility-change"));
    };

    toggle.addEventListener("click", () => {
      const next = toggle.getAttribute("aria-checked") !== "true";
      toggle.setAttribute("aria-checked", next ? "true" : "false");
      update();
    });

    update();
  }

  function addServiceCurrentFilter(panel, groups, isFrench) {
    addCurrentItemFilter(
      panel,
      groups,
      isFrench,
      {
        datasetKey: "currentService",
        filterClass: "service-current-filter",
        switchText: isFrench ? "Actuels" : "Current",
        panelClass: "is-filtering-current-services",
        countLabel: count => count === 1 ? "1 service" : `${count} services`,
        countText: count => isFrench
          ? `${count} actuel${count === 1 ? "" : "s"}`
          : `${count} current`
      }
    );
  }

  const PUBLICATION_RANK_ORDER = ["a*", "a", "b", "c", "q1", "q2", "q3", "q4", "unranked"];

  function publicationRankLabel(rank, isFrench) {
    if (rank === "unranked") return isFrench ? "Non classées" : "Unranked";
    return rank.toUpperCase();
  }

  // Settings button (gear) opening a small panel of rank chips: CORE A*/A/B/C for
  // conferences, Q1–Q4 for journals. Every rank starts shown; `onChange` gets the
  // set of ranks left on.
  function createPublicationRankSettings(ranks, isFrench, onChange) {
    const enabled = new Set(ranks);
    const wrap = createEl("span", { class: "publication-rank-settings" });
    const button = createEl("button", {
      class: "publication-bulk-button publication-rank-button",
      type: "button",
      "aria-haspopup": "true",
      "aria-expanded": "false",
      "aria-label": isFrench ? "Filtrer par rang" : "Filter by rank",
      title: isFrench ? "Filtrer par rang" : "Filter by rank"
    });
    button.append(createEl("span", { class: "publication-rank-icon", "aria-hidden": "true" }));
    const dot = createEl("span", { class: "publication-rank-dot", "aria-hidden": "true" });
    button.append(dot);

    const menu = createEl("div", {
      class: "publication-rank-menu",
      role: "group",
      "aria-label": isFrench ? "Rangs affichés" : "Ranks shown"
    });
    menu.hidden = true;

    const chipGroups = [
      { title: isFrench ? "Conférences (CORE)" : "Conferences (CORE)", ranks: ["a*", "a", "b", "c"] },
      { title: isFrench ? "Revues" : "Journals", ranks: ["q1", "q2", "q3", "q4"] },
      { title: isFrench ? "Autres" : "Other", ranks: ["unranked"] }
    ];
    const chips = [];
    chipGroups.forEach(({ title, ranks: groupRanks }) => {
      const present = groupRanks.filter((rank) => ranks.includes(rank));
      if (present.length === 0) return;
      const row = createEl("div", { class: "publication-rank-row" });
      row.append(createEl("span", { class: "publication-rank-row-title", textContent: title }));
      const chipList = createEl("div", { class: "publication-rank-chips" });
      present.forEach((rank) => {
        const chip = createEl("button", {
          class: "publication-rank-chip",
          type: "button",
          "aria-pressed": "true",
          textContent: publicationRankLabel(rank, isFrench)
        });
        chip.dataset.rank = rank;
        chip.addEventListener("click", () => {
          if (enabled.has(rank)) enabled.delete(rank);
          else enabled.add(rank);
          refresh();
        });
        chips.push(chip);
        chipList.append(chip);
      });
      row.append(chipList);
      menu.append(row);
    });

    const reset = createEl("button", {
      class: "publication-rank-reset",
      type: "button",
      textContent: isFrench ? "Tout afficher" : "Show all"
    });
    reset.addEventListener("click", () => {
      ranks.forEach((rank) => enabled.add(rank));
      refresh();
    });
    menu.append(reset);
    wrap.append(button);
    // The panel lives on <body>: the sticky tab bar clips what overflows it on phones.
    document.body.append(menu);

    function refresh() {
      chips.forEach((chip) => {
        chip.setAttribute("aria-pressed", enabled.has(chip.dataset.rank) ? "true" : "false");
      });
      const filtering = enabled.size < ranks.length;
      button.classList.toggle("is-active", filtering);
      reset.disabled = !filtering;
      onChange(new Set(enabled));
    }

    const place = () => {
      const rect = button.getBoundingClientRect();
      const margin = 8;
      menu.style.top = `${Math.round(rect.bottom + 8)}px`;
      const width = menu.offsetWidth;
      const left = Math.min(
        Math.max(margin, rect.right - width),
        window.innerWidth - width - margin
      );
      menu.style.left = `${Math.round(left)}px`;
    };
    const setOpen = (open) => {
      menu.hidden = !open;
      button.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) place();
    };
    window.addEventListener("resize", () => { if (!menu.hidden) place(); });
    window.addEventListener("scroll", () => { if (!menu.hidden) place(); }, { passive: true });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      setOpen(menu.hidden);
    });
    document.addEventListener("click", (event) => {
      if (!menu.hidden && !wrap.contains(event.target) && !menu.contains(event.target)) setOpen(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !menu.hidden) {
        setOpen(false);
        button.focus();
      }
    });

    reset.disabled = true;
    return wrap;
  }

  function addPublicationFilter(panel, isFrench) {
    const groups = Array.from(panel.querySelectorAll(".publication-group"));
    if (groups.length === 0) return;

    const allItems = groups.flatMap((group) => Array.from(group.querySelectorAll("li")));
    const ranks = PUBLICATION_RANK_ORDER.filter((rank) =>
      allItems.some((item) => item.dataset.rank === rank));
    const hasRankFilter = ranks.length > 1;
    let enabledRanks = new Set(ranks);

    const control = createEl("div", { class: "publication-filter" });
    const count = createEl("span", {
      class: "publication-filter-count",
      textContent: ""
    });
    const bulkActions = createEl("span", {
      class: "publication-bulk-actions"
    });
    const bulkToggle = createEl("button", {
      class: "publication-bulk-button publication-bulk-toggle",
      type: "button",
      "aria-label": isFrench ? "Tout ouvrir" : "Expand all publications",
      "aria-pressed": "false",
      title: isFrench ? "Tout ouvrir" : "Expand all publications"
    });
    const bulkIcon = createEl("span", {
      class: "publication-bulk-icon publication-bulk-icon-expand",
      "aria-hidden": "true"
    });
    bulkToggle.append(bulkIcon);

    if (hasRankFilter) {
      bulkActions.append(createPublicationRankSettings(ranks, isFrench, (enabled) => {
        enabledRanks = enabled;
        update();
      }));
    }
    bulkActions.append(bulkToggle);
    control.append(count, bulkActions);

    const firstGroup = groups[0];
    panel.insertBefore(control, firstGroup);

    const visibleGroups = () => groups.filter((group) => !group.hidden);

    const refreshBulkToggle = () => {
      const visible = visibleGroups();
      const allOpen = visible.length > 0 && visible.every((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        return toggleButton && toggleButton.getAttribute("aria-expanded") === "true";
      });
      const labelText = allOpen
        ? (isFrench ? "Tout fermer" : "Collapse all publications")
        : (isFrench ? "Tout ouvrir" : "Expand all publications");
      bulkToggle.setAttribute("aria-pressed", allOpen ? "true" : "false");
      bulkToggle.setAttribute("aria-label", labelText);
      bulkToggle.title = labelText;
      bulkToggle.disabled = visible.length === 0;
      bulkIcon.className = `publication-bulk-icon ${allOpen ? "publication-bulk-icon-collapse" : "publication-bulk-icon-expand"}`;
    };

    const setAllOpen = (open) => {
      visibleGroups().forEach((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        const body = group.querySelector(".publication-list");
        if (toggleButton && body) setPublicationGroupOpen(toggleButton, body, open);
      });
      refreshBulkToggle();
    };

    const update = () => {
      const rankFiltering = enabledRanks.size < ranks.length;
      const filtering = rankFiltering;
      let visibleTotal = 0;

      groups.forEach((group) => {
        const toggleButton = group.querySelector(".publication-toggle");
        const body = group.querySelector(".publication-list");
        const items = Array.from(group.querySelectorAll("li"));
        let visibleInGroup = 0;

        items.forEach((item) => {
          const show = !rankFiltering || enabledRanks.has(item.dataset.rank);
          item.hidden = !show;
          if (show) visibleInGroup += 1;
        });

        group.hidden = filtering && visibleInGroup === 0;
        visibleTotal += visibleInGroup;

        const meta = group.querySelector(".publication-toggle-meta");
        if (meta) {
          meta.textContent = visibleInGroup === 1 ? "1 publication" : `${visibleInGroup} publications`;
        }

        if (filtering && visibleInGroup > 0 && toggleButton && body) {
          setPublicationGroupOpen(toggleButton, body, true);
        }
      });

      count.textContent = filtering
        ? (isFrench ? `${visibleTotal} affichée${visibleTotal === 1 ? "" : "s"}` : `${visibleTotal} shown`)
        : "";
      refreshBulkToggle();
    };

    bulkToggle.addEventListener("click", () => {
      const shouldOpen = bulkToggle.getAttribute("aria-pressed") !== "true";
      setAllOpen(shouldOpen);
    });
    groups.forEach((group) => {
      const toggleButton = group.querySelector(".publication-toggle");
      if (toggleButton) {
        toggleButton.addEventListener("click", () => window.setTimeout(refreshBulkToggle, 210));
      }
    });

    update();
  }

  function enhancePublicationGroups(panel) {
    if (panel.dataset.publicationsEnhanced === "true") return;
    const isFrench = document.documentElement.lang === "fr";

    const isGroupBoundary = (node) =>
      node.nodeType === 1 && (node.tagName === "H3" || node.tagName === "HR");

    const headings = Array.from(panel.children).filter((child) => child.tagName === "H3");
    if (headings.length === 0) return;

    panel.dataset.publicationsEnhanced = "true";

    headings.forEach((heading, index) => {
      const title = (heading.textContent || "").trim();
      const headingId = heading.id || `publication-group-${index + 1}`;
      const contentId = `${headingId}-items`;

      const group = createEl("section", { class: "publication-group" });
      const groupHeading = createEl("h3", { class: "publication-heading", id: headingId });
      const toggle = createEl("button", {
        class: "publication-toggle",
        type: "button",
        "aria-expanded": "false",
        "aria-controls": contentId
      });
      const arrow = createEl("span", {
        class: "publication-toggle-arrow",
        "aria-hidden": "true"
      });
      const toggleMain = createEl("span", {
        class: "publication-toggle-main"
      });
      const label = createEl("span", {
        class: "publication-toggle-label",
        textContent: title
      });
      const meta = createEl("span", {
        class: "publication-toggle-meta",
        textContent: ""
      });
      const body = createEl("div", {
        class: "publication-list",
        id: contentId,
        "aria-hidden": "true"
      });
      body.hidden = true;
      if ("inert" in body) body.inert = true;

      toggleMain.append(label, meta);
      toggle.append(arrow, toggleMain);
      groupHeading.append(toggle);
      group.append(groupHeading, body);
      heading.parentNode.insertBefore(group, heading);

      let node = heading.nextSibling;
      heading.remove();
      while (node && !isGroupBoundary(node)) {
        const next = node.nextSibling;
        body.append(node);
        node = next;
      }

      const count = body.querySelectorAll("li").length;
      body.querySelectorAll("li").forEach((item) => {
        item.classList.add("publication-item");
        const rankMarker = item.querySelector(".publication-rank");
        item.dataset.rank = rankMarker?.dataset.rank || "unranked";
      });
      meta.textContent = count === 1 ? "1 publication" : `${count} publications`;

      toggle.addEventListener("click", () => {
        setPublicationGroupOpen(toggle, body, toggle.getAttribute("aria-expanded") !== "true");
      });
    });

    addPublicationFilter(panel, isFrench);
  }

  function enhancePublicationGraph(panel) {
    const isFrench = document.documentElement.lang === "fr";
    const controls = panel.querySelector(".publication-filter");
    if (!controls) return;
    const list = createEl("div", { class: "publication-list-view" });
    for (const node of [...panel.childNodes]) if (node !== controls) list.append(node);
    const graph = createEl("div", { class: "publication-graph", id: "publication-graph", hidden: true });
    const notice = createEl("span", { class: "publication-graph-notice", role: "status" });
    const switcher = createEl("div", { class: "publication-view-switch", role: "group", "aria-label": isFrench ? "Vue des publications" : "Publication view" });
    const listButton = createEl("button", { type: "button", textContent: isFrench ? "Liste" : "List", "aria-pressed": "true" });
    const graphButton = createEl("button", { type: "button", textContent: isFrench ? "Graphe 3D" : "3D graph", "aria-pressed": "false", "aria-controls": "publication-graph" });
    switcher.append(listButton, graphButton);
    controls.prepend(switcher);
    panel.append(notice, list, graph);
    let loading = null;
    function setView(showGraph) {
      list.hidden = showGraph;
      graph.hidden = !showGraph;
      controls.classList.toggle("is-graph-view", showGraph);
      listButton.setAttribute("aria-pressed", String(!showGraph));
      graphButton.setAttribute("aria-pressed", String(showGraph));
      if (!showGraph) return;
      if (!loading) {
        notice.textContent = isFrench ? "Chargement du graphe…" : "Loading graph…";
        graphButton.setAttribute("aria-busy", "true");
        loading = import(new URL("publication-graph.mjs", searchAssetBase))
          .then(module => module.mountPublicationGraph(graph, { isFrench, dataUrl: new URL("publication-graph.json", searchAssetBase) }))
          .then(() => { notice.textContent = ""; })
          .catch(() => {
            loading = null;
            notice.textContent = isFrench ? "Graphe indisponible. La liste reste accessible." : "Graph unavailable. The publication list is still available.";
            setView(false);
          }).finally(() => graphButton.removeAttribute("aria-busy"));
      }
    }
    listButton.addEventListener("click", () => setView(false));
    graphButton.addEventListener("click", () => setView(true));
    panel.addEventListener("publication-list-request", () => setView(false));
  }

  function enhanceServiceGroups(panel) {
    if (panel.dataset.servicesEnhanced === "true") return;

    const isFrench = document.documentElement.lang === "fr";
    const isGroupBoundary = (node) =>
      node.nodeType === 1 && (node.tagName === "H3" || node.tagName === "HR");

    const headings = Array.from(panel.children).filter((child) => child.tagName === "H3");
    if (headings.length === 0) return;

    panel.dataset.servicesEnhanced = "true";

    headings.forEach((heading, index) => {
      const title = (heading.textContent || "").trim();
      const headingId = heading.id || `service-group-${index + 1}`;
      const contentId = `${headingId}-items`;

      // A `###` group without a year ("Permanent") holds the ongoing services:
      // it stays a plain list, shown on the front of the services flip card.
      if (!/\b(?:19|20)\d{2}\b/.test(title)) {
        const permanent = createEl("div", { class: "service-permanent-group", id: headingId });
        permanent.dataset.title = title;
        heading.parentNode.insertBefore(permanent, heading);
        let node = heading.nextSibling;
        heading.remove();
        while (node && !isGroupBoundary(node)) {
          const next = node.nextSibling;
          permanent.append(node);
          node = next;
        }
        permanent.querySelectorAll("li").forEach((item) => {
          const marker = item.querySelector(".current-item-marker, .service-current-marker");
          if (marker) marker.remove();
          item.classList.add("service-item", "service-permanent-item");
        });
        return;
      }

      const group = createEl("section", { class: "publication-group service-group" });
      const groupHeading = createEl("h3", { class: "publication-heading service-heading", id: headingId });
      const toggle = createEl("button", {
        class: "publication-toggle service-toggle",
        type: "button",
        "aria-expanded": "false",
        "aria-controls": contentId
      });
      const arrow = createEl("span", {
        class: "publication-toggle-arrow",
        "aria-hidden": "true"
      });
      const toggleMain = createEl("span", {
        class: "publication-toggle-main"
      });
      const label = createEl("span", {
        class: "publication-toggle-label",
        textContent: title
      });
      const meta = createEl("span", {
        class: "publication-toggle-meta",
        textContent: ""
      });
      const body = createEl("div", {
        class: "publication-list service-list",
        id: contentId,
        "aria-hidden": "true"
      });
      body.hidden = true;
      if ("inert" in body) body.inert = true;

      toggleMain.append(label, meta);
      toggle.append(arrow, toggleMain);
      groupHeading.append(toggle);
      group.append(groupHeading, body);
      heading.parentNode.insertBefore(group, heading);

      let node = heading.nextSibling;
      heading.remove();
      while (node && !isGroupBoundary(node)) {
        const next = node.nextSibling;
        body.append(node);
        node = next;
      }

      body.querySelectorAll("li").forEach((item) => {
        const marker = item.querySelector(".current-item-marker, .service-current-marker");
        const isCurrent = Boolean(marker);
        if (marker) marker.remove();
        item.classList.add("service-item");
        item.dataset.currentService = "false";
        if (isCurrent) {
          setMarkedCurrentItem(item, "currentService", "service-current-item", isFrench);
        }
      });

      const count = body.querySelectorAll("li").length;
      if (isFrench) {
        meta.textContent = count === 1 ? "1 service" : `${count} services`;
      } else {
        meta.textContent = count === 1 ? "1 service" : `${count} services`;
      }

      toggle.addEventListener("click", () => {
        setPublicationGroupOpen(toggle, body, toggle.getAttribute("aria-expanded") !== "true");
      });
    });

    const serviceGroups = Array.from(panel.querySelectorAll(".service-group"));
    const permanentGroups = Array.from(panel.querySelectorAll(".service-permanent-group"));
    addServiceCurrentFilter(panel, serviceGroups, isFrench);
    addGroupBulkToggle(
      panel,
      serviceGroups,
      {
        open: isFrench ? "Tout ouvrir" : "Expand all services",
        close: isFrench ? "Tout fermer" : "Collapse all services"
      }
    );
    if (permanentGroups.length > 0) {
      buildServiceFlipCard(panel, permanentGroups, serviceGroups, isFrench);
    }
  }

  // Two faces of one card: the permanent services (no years) on the front,
  // the non-permanent ones (grouped by year) on the back.
  function buildServiceFlipCard(panel, permanentGroups, datedGroups, isFrench) {
    const isBoundary = (node) => node.nodeType === 1 && node.tagName === "HR";
    const first = Array.from(panel.children).find((element) => !isBoundary(element));
    if (!first) return;

    const permanentCount = permanentGroups.reduce((sum, group) => sum + group.querySelectorAll("li").length, 0);
    const datedCount = datedGroups.reduce((sum, group) => sum + group.querySelectorAll("li").length, 0);
    const faces = {
      permanent: {
        title: permanentGroups[0].dataset.title || (isFrench ? "Permanents" : "Permanent"),
        count: permanentCount
      },
      dated: {
        title: isFrench ? "Non permanents" : "Non-permanent",
        count: datedCount
      }
    };

    const flip = createEl("div", { class: "service-flip" });
    flip.dataset.face = "permanent";
    const switcher = createEl("div", {
      class: "service-flip-switch",
      role: "group",
      "aria-label": isFrench ? "Type de services" : "Kind of services"
    });
    const controlsRow = createEl("div", { class: "service-controls" });
    const faceTools = createEl("div", { class: "service-face-tools" });
    faceTools.hidden = true;
    controlsRow.append(switcher, faceTools);
    const card = createEl("div", { class: "service-flip-card" });
    const inner = createEl("div", { class: "service-flip-inner" });

    const buttons = {};
    const faceEls = {};
    Object.entries(faces).forEach(([key, face]) => {
      const faceId = `service-face-${key}`;
      const button = createEl("button", {
        class: "service-flip-option",
        type: "button",
        "aria-controls": faceId,
        "aria-pressed": key === "permanent" ? "true" : "false"
      });
      button.append(
        createEl("span", { class: "service-flip-option-label", textContent: face.title }),
        createEl("span", { class: "service-flip-option-count", textContent: String(face.count) })
      );
      switcher.append(button);
      buttons[key] = button;

      const faceEl = createEl("section", {
        class: `service-face service-face-${key}`,
        id: faceId,
        "aria-label": face.title
      });
      faceEl.dataset.face = key;
      const body = createEl("div", { class: "service-face-body" });
      faceEl.append(body);
      faceEls[key] = { el: faceEl, body };
      inner.append(faceEl);
    });

    panel.insertBefore(flip, first);
    let node = flip.nextSibling;
    while (node && !isBoundary(node)) {
      const next = node.nextSibling;
      const target = permanentGroups.includes(node) ? faceEls.permanent : faceEls.dated;
      target.body.append(node);
      node = next;
    }
    // The switch already labels each face; keep its actions on that same row.
    Array.from(faceEls.dated.body.children).forEach((child) => {
      if (child.classList.contains("section-bulk-toolbar") || child.classList.contains("publication-filter")) {
        faceTools.append(child);
      }
    });
    faceEls.dated.el.hidden = true;
    if ("inert" in faceEls.dated.el) faceEls.dated.el.inert = true;

    card.append(inner);
    flip.append(controlsRow, card);

    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const activeFace = () => faceEls[flip.dataset.face].el;
    const syncHeight = () => {
      const height = activeFace().offsetHeight;
      if (height > 0) inner.style.height = `${height}px`;
    };

    function show(key, options = {}) {
      if (!faceEls[key] || flip.dataset.face === key) return;
      const incoming = faceEls[key].el;
      const outgoing = activeFace();
      window.clearTimeout(flip.flipTimer);

      incoming.hidden = false;
      if ("inert" in incoming) incoming.inert = false;
      if ("inert" in outgoing) outgoing.inert = true;
      flip.dataset.face = key;
      faceTools.hidden = key !== "dated";
      Object.entries(buttons).forEach(([name, button]) => {
        button.setAttribute("aria-pressed", name === key ? "true" : "false");
      });
      syncHeight();

      const instant = reducedMotion || options.animate === false;
      flip.classList.toggle("is-instant", instant);
      flip.flipTimer = window.setTimeout(() => {
        if (flip.dataset.face !== key) return;
        outgoing.hidden = true;
        flip.classList.remove("is-instant");
      }, instant ? 0 : 700);
    }

    Object.entries(buttons).forEach(([key, button]) => {
      button.addEventListener("click", () => show(key));
    });

    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(syncHeight);
      observer.observe(faceEls.permanent.el);
      observer.observe(faceEls.dated.el);
    } else {
      window.addEventListener("resize", syncHeight);
    }
    panel.addEventListener("groups-visibility-change", () => window.setTimeout(syncHeight, 210));

    // Search and links can point into the hidden face: turn the card over first.
    flip.showServiceFace = show;
    flip.classList.add("is-ready");
  }

  function revealServiceFace(target, options = {}) {
    const face = target?.closest?.(".service-face");
    const flip = face?.closest(".service-flip");
    if (face && flip && typeof flip.showServiceFace === "function") {
      flip.showServiceFace(face.dataset.face, options);
    }
  }

  function revealMatchingServiceFace(panel, query) {
    const q = query.toLowerCase();
    panel.querySelectorAll(".service-flip").forEach((flip) => {
      const active = flip.querySelector(`.service-face[data-face="${flip.dataset.face}"]`);
      if (active && (active.textContent || "").toLowerCase().includes(q)) return;
      const other = Array.from(flip.querySelectorAll(".service-face"))
        .find((face) => face !== active && (face.textContent || "").toLowerCase().includes(q));
      if (other) revealServiceFace(other, { animate: false });
    });
  }

  function enhanceStudentGroups(panel) {
    enhanceDatedGroups(panel, {
      flag: "studentsEnhanced",
      groupClass: "student-group",
      headingClass: "student-heading",
      toggleClass: "student-toggle",
      listClass: "student-list",
      itemClass: "student-item",
      currentClass: "student-current-item",
      datasetKey: "currentStudent",
      filterClass: "student-current-filter",
      switchText: isFrench => isFrench ? "Étudiants actuels" : "Current Students",
      panelClass: "is-filtering-current-students",
      countLabel: (count, isFrench) => isFrench
        ? (count === 1 ? "1 étudiant" : `${count} étudiants`)
        : (count === 1 ? "1 student" : `${count} students`),
      countText: (count, isFrench) => isFrench
        ? `${count} actuel${count === 1 ? "" : "s"}`
        : `${count} current`,
      bulkOpen: isFrench => isFrench ? "Tout ouvrir" : "Expand all students",
      bulkClose: isFrench => isFrench ? "Tout fermer" : "Collapse all students",
      fallbackLatest: false
    });
  }

  function enhanceTalkGroups(panel) {
    enhanceDatedGroups(panel, {
      flag: "talksEnhanced",
      groupClass: "talk-group",
      headingClass: "talk-heading",
      toggleClass: "talk-toggle",
      listClass: "talk-list",
      itemClass: "talk-item",
      currentClass: "talk-current-item",
      datasetKey: "currentTalk",
      filterClass: "talk-current-filter",
      switchText: isFrench => isFrench ? "Présentations actuelles" : "Current Talks",
      panelClass: "is-filtering-current-talks",
      countLabel: (count, isFrench) => isFrench
        ? (count === 1 ? "1 présentation" : `${count} présentations`)
        : (count === 1 ? "1 talk" : `${count} talks`),
      countText: (count, isFrench) => isFrench
        ? `${count} actuelle${count === 1 ? "" : "s"}`
        : `${count} current`,
      bulkOpen: isFrench => isFrench ? "Tout ouvrir" : "Expand all talks",
      bulkClose: isFrench => isFrench ? "Tout fermer" : "Collapse all talks",
      fallbackLatest: false
    });
  }

  function enhanceDatedGroups(panel, options) {
    if (panel.dataset[options.flag] === "true") return;

    const isFrench = document.documentElement.lang === "fr";
    const isGroupBoundary = (node) =>
      node.nodeType === 1 && (node.tagName === "H3" || node.tagName === "HR");

    const headings = Array.from(panel.children).filter((child) => child.tagName === "H3");
    if (headings.length === 0) return;

    panel.dataset[options.flag] = "true";
    let currentCount = 0;
    let firstGroup = null;

    headings.forEach((heading, index) => {
      const title = (heading.textContent || "").trim();
      const headingId = heading.id || `${options.groupClass}-${index + 1}`;
      const contentId = `${headingId}-items`;

      const group = createEl("section", { class: `publication-group ${options.groupClass}` });
      const groupHeading = createEl("h3", { class: `publication-heading ${options.headingClass}`, id: headingId });
      const toggle = createEl("button", {
        class: `publication-toggle ${options.toggleClass}`,
        type: "button",
        "aria-expanded": "false",
        "aria-controls": contentId
      });
      const arrow = createEl("span", {
        class: "publication-toggle-arrow",
        "aria-hidden": "true"
      });
      const toggleMain = createEl("span", {
        class: "publication-toggle-main"
      });
      const label = createEl("span", {
        class: "publication-toggle-label",
        textContent: title
      });
      const meta = createEl("span", {
        class: "publication-toggle-meta",
        textContent: ""
      });
      const body = createEl("div", {
        class: `publication-list ${options.listClass}`,
        id: contentId,
        "aria-hidden": "true"
      });
      body.hidden = true;
      if ("inert" in body) body.inert = true;

      toggleMain.append(label, meta);
      toggle.append(arrow, toggleMain);
      groupHeading.append(toggle);
      group.append(groupHeading, body);
      heading.parentNode.insertBefore(group, heading);

      let node = heading.nextSibling;
      heading.remove();
      while (node && !isGroupBoundary(node)) {
        const next = node.nextSibling;
        body.append(node);
        node = next;
      }

      const count = body.querySelectorAll("li").length;
      body.querySelectorAll("li").forEach((item) => {
        const marker = item.querySelector(".current-item-marker, .service-current-marker");
        const isCurrent = Boolean(marker);
        if (marker) marker.remove();
        item.classList.add(options.itemClass);
        item.dataset[options.datasetKey] = "false";
        if (isCurrent) {
          setMarkedCurrentItem(item, options.datasetKey, options.currentClass, isFrench);
          currentCount += 1;
        }
      });
      meta.textContent = options.countLabel(count, isFrench);
      if (!firstGroup) firstGroup = group;

      toggle.addEventListener("click", () => {
        setPublicationGroupOpen(toggle, body, toggle.getAttribute("aria-expanded") !== "true");
      });
    });

    const groups = Array.from(panel.querySelectorAll(`.${options.groupClass}`));
    if (currentCount === 0 && options.fallbackLatest && firstGroup) {
      firstGroup.querySelectorAll("li").forEach((item) => {
        setMarkedCurrentItem(item, options.datasetKey, options.currentClass, isFrench);
      });
    }

    addCurrentItemFilter(
      panel,
      groups,
      isFrench,
      {
        datasetKey: options.datasetKey,
        filterClass: options.filterClass,
        switchText: options.switchText(isFrench),
        panelClass: options.panelClass,
        countLabel: count => options.countLabel(count, isFrench),
        countText: count => options.countText(count, isFrench)
      }
    );
    addGroupBulkToggle(
      panel,
      groups,
      {
        open: options.bulkOpen(isFrench),
        close: options.bulkClose(isFrench)
      }
    );
  }

  document.addEventListener("DOMContentLoaded", () => {
    const main = document.querySelector("main#cv");
    if (!main) return;

    const h2s = Array.from(main.querySelectorAll("h2"));
    if (h2s.length === 0) return;

    // --------- Build shell (header + sticky UI + panels) ----------
    const usedIds = new Set();

    const shell = createEl("div", { class: "cv-shell" });
    const header = createEl("header", { class: "site-header" });
    const headerRow = createEl("div", { class: "header-row" });
    const headerTitle = createEl("div", { class: "header-title" });
    const headerActions = createEl("div", { class: "header-actions" });
    const sticky = createEl("div", { class: "sticky-ui" });
    const isFrench = document.documentElement.lang === "fr";

    // ---------------- NEW: Top emoji bar (theme + quick links) ----------------
    const topbar = createEl("div", {
      class: "topbar",
      role: "navigation",
      "aria-label": "Quick links"
    });

    // Theme toggle button (☀️/🌙) with persistence
    const THEME_KEY = "cv-theme";
    const themeBtn = createEl("button", {
      class: "topbar-btn topbar-theme",
      type: "button",
      "aria-label": "Toggle theme",
      title: "Toggle theme",
      textContent: "☀️"
    });

    function applyTheme(theme) {
      document.documentElement.classList.remove("theme-light", "theme-dark");
      if (theme === "light") document.documentElement.classList.add("theme-light");
      if (theme === "dark") document.documentElement.classList.add("theme-dark");
    }

    function preferredTheme() {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }

    function currentTheme() {
      if (document.documentElement.classList.contains("theme-dark")) return "dark";
      if (document.documentElement.classList.contains("theme-light")) return "light";
      return preferredTheme();
    }

    function updateThemeIcon() {
      const nextTheme = currentTheme() === "dark" ? "light" : "dark";
      const label = nextTheme === "light"
        ? (isFrench ? "Passer au thème clair" : "Switch to light theme")
        : (isFrench ? "Passer au thème sombre" : "Switch to dark theme");

      themeBtn.textContent = nextTheme === "light" ? "☀️" : "🌙";
      themeBtn.setAttribute("aria-label", label);
      themeBtn.title = label;
    }

    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === "light" || savedTheme === "dark") applyTheme(savedTheme);
    updateThemeIcon();

    themeBtn.addEventListener("click", () => {
      const next = currentTheme() === "dark" ? "light" : "dark";
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
      updateThemeIcon();
    });

    const languageBtn = createEl("a", {
      class: "topbar-btn header-language",
      href: isFrench ? "../index.html" : "fr/",
      "aria-label": isFrench ? "Voir en anglais" : "Voir en français",
      title: isFrench ? "Voir en anglais" : "Voir en français",
      textContent: isFrench ? "🇬🇧" : "🇫🇷"
    });
    const sectionHashTranslations = {
      toFr: {
        "about-me": "a-propos-de-moi",
        news: "nouvelles",
        blog: "blog",
        publications: "publications",
        services: "services",
        current: "actuel",
        teaching: "enseignement",
        software: "logiciels",
        students: "etudiants",
        "public-talks": "presentations-publiques",
        latexdo: "latexdo"
      },
      toEn: {
        "a-propos-de-moi": "about-me",
        nouvelles: "news",
        blog: "blog",
        publications: "publications",
        services: "services",
        actuel: "current",
        enseignement: "teaching",
        logiciels: "software",
        etudiants: "students",
        "presentations-publiques": "public-talks",
        latexdo: "latexdo"
      }
    };

    function decodeHashValue(value) {
      try {
        return decodeURIComponent(value);
      } catch (_err) {
        return value;
      }
    }

    function translateHashValue(value) {
      const normalized = slugify(decodeHashValue(value));
      if (!normalized) return "";
      const direction = isFrench ? sectionHashTranslations.toEn : sectionHashTranslations.toFr;
      return direction[normalized] || normalized;
    }

    const assetPrefix = isFrench ? "../assets/" : "assets/";
    const quickLinks = [
      { href: isFrench ? "../cv-full/cv-fr.pdf" : "cv-full/cv-en.pdf", label: isFrench ? "CV complet" : "Full CV", icon: "📄" },
      { href: "mailto:omar.abedelkader@inria.fr", label: isFrench ? "E-mail" : "Email", icon: "✉️" },
      //{ href: "https://omarabedelkader.github.io", label: isFrench ? "Site web" : "Website", icon: "🌐" },
      //{ href: "https://huggingface.co/omarabedelkader", label: "Hugging Face", icon: "🤗" },
      { href: "https://github.com/omarabedelkader", label: "GitHub", src: `${assetPrefix}github.svg`, className: "topbar-github" },
      //{ href: "https://ollama.com/omarabedelkader", label: "Ollama", icon: "🦙" },
      { href: "https://www.linkedin.com/in/omarabedelkader/", label: "LinkedIn", icon: "in", className: "topbar-linkedin" },
      { href: "https://orcid.org/0009-0005-1339-5683", label: "ORCID", src: `${assetPrefix}orcid.svg`, className: "topbar-orcid" },
      { href: "https://dblp.org/pid/426/8188.html", label: "DBLP", src: `${assetPrefix}dblp.svg`, className: "topbar-dblp" },
      { href: "https://conf.researchr.org/profile/omarabedelkader", label: "Researchr", src: `${assetPrefix}researchr.png`, className: "topbar-researchr" },
      { href: "https://scholar.google.com/citations?hl=fr&user=Wl01zhQAAAAJ", label: isFrench ? "Google Scholar" : "Google Scholar", icon: "🎓" }
    ];

    quickLinks.forEach((l) => {
      const attrs = {
        class: l.className ? `topbar-btn ${l.className}` : "topbar-btn",
        href: l.href,
        "aria-label": l.label,
        title: l.label
      };
      if (!l.src) attrs.textContent = l.icon;
      if (!String(l.href).startsWith("mailto:") && l.external !== false) {
        attrs.target = "_blank";
        attrs.rel = "me noopener noreferrer";
      }
      const a = createEl("a", attrs);
      if (l.src) {
        a.append(createEl("img", {
          class: "topbar-logo",
          src: l.src,
          alt: "",
          decoding: "async",
          draggable: false
        }));
      }
      topbar.append(a);
    });
    // ------------------------------------------------------------------------

    const searchWrap = createEl("div", { class: "search-wrap" });
    const searchLabel = createEl("label", { class: "search-label" });
    const searchLabelText = createEl("span", {
      class: "search-label-text",
      textContent: isFrench ? "Rechercher" : "Search"
    });
    const searchInput = createEl("input", {
      class: "search-input",
      type: "search",
      placeholder: isFrench ? "Que voulez-vous trouver ?" : "What do you want to find?",
      autocomplete: "off",
      inputMode: "search",
      enterKeyHint: "search",
      "aria-label": isFrench ? "Rechercher" : "Search",
      spellcheck: false
    });
    searchLabel.append(searchLabelText, searchInput);

    const searchMeta = createEl("div", { class: "search-meta" });
    const searchCount = createEl("span", { class: "search-count", role: "status", "aria-live": "polite" });
    const searchStatus = createEl("span", { class: "search-status", id: "search-status", role: "status" });
    const searchSummary = createEl("div", { class: "search-summary" }, [searchCount, searchStatus]);
    searchInput.setAttribute("aria-describedby", "search-status");
    searchInput.setAttribute("aria-controls", "site-search-results");
    searchInput.maxLength = 240;
    const searchClear = createEl("button", { class: "search-clear", type: "button", textContent: isFrench ? "Effacer" : "Clear" });
    searchMeta.append(searchSummary, searchClear);

    const results = createEl("div", { id: "site-search-results", class: "search-results", role: "region", "aria-label": isFrench ? "Résultats de recherche" : "Search results" });

    searchWrap.append(searchLabel, searchMeta, results);
    headerActions.append(searchWrap, languageBtn, themeBtn);

    const tabs = createEl("nav", {
      class: "tabs",
      role: "tablist",
       "aria-label": isFrench ? "Sections du CV" : "CV sections"
    });

    const panels = createEl("div", { class: "panels" });

    // The tab bar row also holds the active section's own controls (filters,
    // "expand all"), on the right, instead of a separate row inside the panel.
    const tabRow = createEl("div", { class: "tabs-row" });
    const tabTools = createEl("div", { class: "tab-tools" });
    tabRow.append(tabs, tabTools);
    sticky.append(tabRow);
    shell.append(header, sticky, panels);

    // --------- Move content before first H2 into header ----------
    const firstH2 = h2s[0];
    while (main.firstChild && main.firstChild !== firstH2) {
      header.append(main.firstChild);
    }
    const title = header.querySelector("h1");
    if (title) {
      const titleLink = createEl("a", {
        class: "home-title-link",
        href: isFrench ? "../index.html#about-me" : "#about-me",
        "aria-label": isFrench ? "Retour à la page principale en anglais" : "Return to About Me",
        title: isFrench ? "Retour à la page principale en anglais" : "Return to About Me"
      });
      while (title.firstChild) titleLink.append(title.firstChild);
      title.append(titleLink);
      headerTitle.append(title);
      headerTitle.append(topbar);
      headerRow.append(headerTitle, headerActions);
      header.insertBefore(headerRow, header.firstChild);
    } else {
      headerTitle.append(topbar);
      headerRow.append(headerTitle);
      headerRow.append(headerActions);
      header.prepend(headerRow);
    }

    const titleBlock = header.querySelector("#title-block-header");
    if (titleBlock && !titleBlock.textContent.trim() && titleBlock.children.length === 0) {
      titleBlock.remove();
    }
    const profileInterests = enhanceProfileInterests(header);
    const profileCurrent = enhanceProfileCurrent(header);
    if (title && profileInterests) headerTitle.append(profileInterests);
    if (title && profileCurrent) headerTitle.append(profileCurrent);

    const mobileViewport = window.matchMedia("(max-width: 680px)");
    const mobileMenu = createEl("div", { class: "mobile-menu", id: "mobile-menu" });
    const menuButton = createEl("button", {
      class: "mobile-menu-toggle",
      type: "button",
      "aria-controls": "mobile-menu",
      "aria-expanded": "false",
      "aria-label": isFrench ? "Ouvrir le menu" : "Open menu"
    });
    for (let i = 0; i < 3; i += 1) {
      menuButton.append(createEl("span", { "aria-hidden": "true" }));
    }
    mobileMenu.hidden = true;
    headerRow.append(menuButton, mobileMenu);

    function setMobileMenuOpen(open, restoreFocus = false) {
      mobileMenu.hidden = !open;
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", isFrench
        ? (open ? "Fermer le menu" : "Ouvrir le menu")
        : (open ? "Close menu" : "Open menu"));
      if (restoreFocus) menuButton.focus({ preventScroll: true });
    }

    function syncMobileMenu() {
      const focusWasInMenu = mobileMenu.contains(document.activeElement);
      const focusWasOnButton = document.activeElement === menuButton;
      setMobileMenuOpen(false);
      if (mobileViewport.matches) {
        mobileMenu.append(headerActions, tabs, topbar);
        tabs.setAttribute("aria-orientation", "vertical");
        if (headerActions.contains(document.activeElement) ||
            tabs.contains(document.activeElement) || topbar.contains(document.activeElement)) {
          menuButton.focus({ preventScroll: true });
        }
      } else {
        headerRow.insertBefore(headerActions, menuButton);
        headerTitle.insertBefore(topbar, title ? title.nextSibling : headerTitle.firstChild);
        tabRow.prepend(tabs);
        tabs.setAttribute("aria-orientation", "horizontal");
        if (focusWasInMenu || focusWasOnButton) languageBtn.focus({ preventScroll: true });
      }
    }

    menuButton.addEventListener("click", () => {
      setMobileMenuOpen(menuButton.getAttribute("aria-expanded") !== "true");
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !mobileMenu.hidden) {
        setMobileMenuOpen(false, true);
      }
    });
    document.addEventListener("click", (event) => {
      if (!mobileMenu.hidden && !mobileMenu.contains(event.target) && !menuButton.contains(event.target)) {
        setMobileMenuOpen(false, mobileMenu.contains(document.activeElement));
      }
    });
    mobileViewport.addEventListener("change", syncMobileMenu);
    syncMobileMenu();

    // --------- Build tabs/panels from each H2 block ----------
    const sections = [];
    const allH2 = Array.from(main.querySelectorAll("h2")); // (fresh, after moves)

    allH2.forEach((h2, idx) => {
      const title = (h2.textContent || `Section ${idx + 1}`).trim();
      const base = slugify(title) || `section-${idx + 1}`;
      const key = uniqueId(base, usedIds);

      const tabId = `tab-${key}`;
      const panelId = `panel-${key}`;

      const tabBtn = createEl("button", {
        class: "tab",
        type: "button",
        id: tabId,
        role: "tab",
        "aria-selected": "false",
        "aria-controls": panelId,
        tabIndex: -1,
        textContent: title
      });

      const panel = createEl("section", {
        class: "tab-panel",
        id: panelId,
        role: "tabpanel",
        "aria-labelledby": tabId
      });
      panel.hidden = true;

      // The tab already labels the section, so do not repeat the same H2 in the panel.
      h2.remove();
      while (main.firstChild && !(main.firstChild.nodeType === 1 && main.firstChild.tagName === "H2")) {
        panel.append(main.firstChild);
      }

      const sectionSlug = slugify(title);
      if (sectionSlug === "publications") {
        enhancePublicationGroups(panel);
        enhancePublicationGraph(panel);
      }
      if (sectionSlug === "services") {
        enhanceServiceGroups(panel);
      }
      if (sectionSlug === "students" || sectionSlug === "etudiants" || sectionSlug === "tudiants") {
        enhanceStudentGroups(panel);
      }
      if (sectionSlug === "public-talks" || sectionSlug === "presentations-publiques" || sectionSlug === "prsentations-publiques") {
        enhanceTalkGroups(panel);
      }

      // Move the panel's controls row (if any) up into the tab bar.
      let tools = null;
      const controls = Array.from(panel.children).find((child) =>
        child.classList.contains("publication-filter") || child.classList.contains("section-bulk-toolbar"));
      if (controls) {
        tools = createEl("div", { class: "tab-tools-group" });
        tools.dataset.panel = panelId;
        tools.hidden = true;
        tools.append(controls);
        tabTools.append(tools);
      }

      tabs.append(tabBtn);
      panels.append(panel);
      sections.push({ title, key, tabBtn, panel, tools });
    });

    // Replace main content with shell
    main.innerHTML = "";
    main.append(shell);

    // Each section also has its own page (publications.html, services.html, ...).
    // The build lists them in tab order; a null entry means the section has no page.
    let sectionPages = null;
    let ownPage = null;
    try {
      const parsed = JSON.parse(main.dataset.sectionPages || "null");
      if (Array.isArray(parsed) && parsed.length === sections.length) sectionPages = parsed;

      // A section page holds only its own section: the other tabs are links to their pages.
      const ownSection = Number.parseInt(main.dataset.ownSection || "", 10);
      const titles = JSON.parse(main.dataset.sectionTitles || "null");
      if (Array.isArray(parsed) && Array.isArray(titles) && sections.length === 1 && parsed[ownSection]) {
        ownPage = parsed[ownSection];
        tabs.innerHTML = "";
        titles.forEach((title, index) => {
          if (index === ownSection) {
            tabs.append(sections[0].tabBtn);
            return;
          }
          tabs.append(createEl("a", {
            class: "tab",
            href: parsed[index] || `./#${slugify(title)}`,
            textContent: title
          }));
        });
      }
    } catch (_err) {
      sectionPages = null;
    }
    const siteTitle = "Omar AbedelKader";

    function showSectionAddress(index) {
      if (!sectionPages) return;
      const page = sectionPages[index];
      window.history.replaceState(null, "", page || `./#${sections[index].key}`);
      document.title = index === 0 ? siteTitle : `${sections[index].title} | ${siteTitle}`;
      updateLanguageHref();
    }

    function matchingSection(hashValue) {
      const normalized = slugify(decodeHashValue(hashValue));
      if (!normalized) return null;
      return sections.find((section) => section.key === normalized || slugify(section.title) === normalized) || null;
    }

    function activeSectionHash() {
      const active = sections.find((section) => section.tabBtn.getAttribute("aria-selected") === "true");
      return active ? active.key : "";
    }

    function languageSourceHash() {
      const rawHash = window.location.hash.replace(/^#/, "");
      if (!rawHash) return activeSectionHash();

      const active = sections.find((section) => section.tabBtn.getAttribute("aria-selected") === "true");
      const decodedHash = decodeHashValue(rawHash);
      const target = document.getElementById(decodedHash) || matchingSection(decodedHash)?.panel || null;
      const targetPanel = target?.closest(".tab-panel") || null;
      if (!active || target === active.panel || targetPanel === active.panel) return rawHash;
      return active.key;
    }

    function updateLanguageHref() {
      const activeIndex = sections.findIndex((section) => section.tabBtn.getAttribute("aria-selected") === "true");
      const activePage = ownPage || (sectionPages && activeIndex >= 0 ? sectionPages[activeIndex] : null);
      if (activePage && !window.location.hash) {
        // Same section, other language: the page names are identical in both.
        languageBtn.href = (isFrench ? "../" : "fr/") + (activePage === "./" ? "" : activePage);
        return;
      }

      const targetHash = translateHashValue(languageSourceHash());
      const baseHref = isFrench ? "../index.html" : "fr/";
      languageBtn.href = targetHash ? `${baseHref}#${encodeURIComponent(targetHash)}` : baseHref;
    }

    function setActive(index, opts = { focus: true, highlightQuery: "" }) {
      const safeIndex = Math.max(0, Math.min(index, sections.length - 1));
      sections.forEach((s, i) => {
        const active = i === safeIndex;
        s.tabBtn.classList.toggle("is-active", active);
        s.tabBtn.setAttribute("aria-selected", active ? "true" : "false");
        s.tabBtn.tabIndex = active ? 0 : -1;
        s.panel.hidden = !active;
        if (s.tools) s.tools.hidden = !active;
      });

      const activeSection = sections[safeIndex];
      if (opts.focus) activeSection.tabBtn.focus({ preventScroll: true });
      activeSection.tabBtn.scrollIntoView({ block: "nearest", inline: "nearest" });

      // Clear and re-apply highlight in active panel if search query exists
      const query = (opts.highlightQuery || "").trim();
      clearMarks(activeSection.panel);
      if (query.length >= 2) {
        activeSection.panel.dispatchEvent(new Event("publication-list-request"));
        openMatchingPublicationGroups(activeSection.panel, query);
        highlightInElement(activeSection.panel, query);
      }
      updateLanguageHref();
    }

    function focusTab(nextIndex) {
      const safe = Math.max(0, Math.min(nextIndex, sections.length - 1));
      sections[safe].tabBtn.focus({ preventScroll: true });
      sections[safe].tabBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    function resolveHashTarget(hash) {
      const raw = String(hash || "").replace(/^#/, "");
      if (!raw) return null;

      let id;
      try {
        id = decodeURIComponent(raw);
      } catch (_err) {
        id = raw;
      }

      let target = document.getElementById(id);
      if (!target && id === "current") {
        target = document.getElementById(isFrench ? "actuel" : "current");
      }
      if (!target) {
        target = matchingSection(id)?.panel || null;
      }
      return target;
    }

    function activateHashTarget(hash, options = {}) {
      const target = resolveHashTarget(hash);
      if (!target) return false;

      const targetPanel = target.closest(".tab-panel");
      const sectionIndex = sections.findIndex((section) => section.panel === targetPanel);
      if (sectionIndex >= 0) {
        setActive(sectionIndex, { focus: false, highlightQuery: searchInput.value });
      }

      if (targetPanel && ["current", "actuel"].includes(target.id)) {
        const currentToggle = targetPanel.querySelector(".service-current-filter .publication-filter-toggle");
        if (currentToggle && currentToggle.getAttribute("aria-checked") !== "true") {
          currentToggle.click();
        }
        revealServiceFace(currentToggle, { animate: false });
      }

      if (target !== targetPanel) targetPanel?.dispatchEvent(new Event("publication-list-request"));
      revealServiceFace(target, { animate: false });
      const group = target.closest(".publication-group, .service-group");
      const groupToggle = group?.querySelector(".publication-toggle");
      const groupBody = group?.querySelector(".publication-list");
      if (groupToggle && groupBody) {
        setPublicationGroupOpen(groupToggle, groupBody, true);
      }

      if (options.updateHistory !== false) {
        window.history.pushState(null, "", hash);
      }
      updateLanguageHref();
      if (options.scroll !== false) {
        window.setTimeout(() => {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 0);
      }
      return true;
    }

    // Click activation
    tabs.addEventListener("click", (e) => {
      const btn = e.target.closest("button[role='tab']");
      if (!btn) return;
      const index = sections.findIndex(s => s.tabBtn === btn);
      if (index >= 0) {
        setActive(index, { focus: false, highlightQuery: searchInput.value });
        showSectionAddress(index);
        if (mobileViewport.matches) setMobileMenuOpen(false, true);
      }
    });

    main.addEventListener("click", (e) => {
      const link = e.target.closest("a[href^='#']");
      if (!link) return;

      const hash = link.getAttribute("href");
      if (activateHashTarget(hash)) {
        e.preventDefault();
        const section = matchingSection(hash.replace(/^#/, ""));
        if (section) showSectionAddress(sections.indexOf(section));
      } else if (ownPage) {
        // The target is in another section: the home page has them all.
        e.preventDefault();
        window.location.href = `./${hash}`;
      }
    });

    // Keyboard navigation (Arrow keys move focus; Enter/Space activates)
    tabs.addEventListener("keydown", (e) => {
      const currentIndex = sections.findIndex(s => s.tabBtn === document.activeElement);
      if (currentIndex === -1) return;

      switch (e.key) {
        case "ArrowDown":
          if (!mobileViewport.matches) break;
          e.preventDefault();
          focusTab((currentIndex + 1) % sections.length);
          break;
        case "ArrowUp":
          if (!mobileViewport.matches) break;
          e.preventDefault();
          focusTab((currentIndex - 1 + sections.length) % sections.length);
          break;
        case "ArrowRight":
          e.preventDefault();
          focusTab((currentIndex + 1) % sections.length);
          break;
        case "ArrowLeft":
          e.preventDefault();
          focusTab((currentIndex - 1 + sections.length) % sections.length);
          break;
        case "Home":
          e.preventDefault();
          focusTab(0);
          break;
        case "End":
          e.preventDefault();
          focusTab(sections.length - 1);
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          setActive(currentIndex, { focus: true, highlightQuery: searchInput.value });
          showSectionAddress(currentIndex);
          if (mobileViewport.matches) setMobileMenuOpen(false, true);
          break;
        default:
          break;
      }
    });

    // --------- Search ----------
    function renderResults(items, query) {
      results.innerHTML = "";
      searchWrap.classList.toggle("has-query", Boolean(query));
      if (!query || items.length === 0) {
        results.classList.remove("is-open");
        searchCount.textContent = query ? (isFrench ? "Aucun résultat" : "No matches") : "";
        return;
      }

      const list = createEl("ul", { class: "results-list" });
      items.slice(0, 10).forEach((item) => {
        const li = createEl("li", { class: "results-item" });
        const btn = createEl("button", {
          class: "results-btn",
          type: "button"
        });

        const title = createEl("div", { class: "results-title", textContent: item.title });
        const snippet = createEl("div", { class: "results-snippet", textContent: item.snippet });

        btn.append(title, snippet);
        btn.addEventListener("click", () => {
          searchDismissed = true;
          ++requestId;
          if (item.section === null) {
            window.location.href = new URL(item.url, searchAssetBase).href;
            return;
          }
          const index = item.section ?? item.index;
          setActive(index, { focus: false, highlightQuery: query });
          showSectionAddress(index);
          if (item.anchor) activateHashTarget(`#${encodeURIComponent(item.anchor)}`);
          searchInput.focus({ preventScroll: true });
          results.classList.remove("is-open");
          if (mobileViewport.matches) setMobileMenuOpen(false, true);
          // Scroll into view nicely
          if (!item.anchor) sections[index].panel.scrollIntoView({ behavior: "smooth", block: "start" });
        });

        li.append(btn);
        list.append(li);
      });

      results.append(list);
      results.classList.add("is-open");
      searchCount.textContent = isFrench
        ? `${items.length} correspondance${items.length === 1 ? "" : "s"}`
        : `${items.length} match${items.length === 1 ? "" : "es"}`;
    }

    function makeSnippet(text, query) {
      const q = query.toLowerCase();
      const t = text.replace(/\s+/g, " ").trim();
      const i = t.toLowerCase().indexOf(q);
      if (i === -1) return t.slice(0, 140) + (t.length > 140 ? "…" : "");
      const start = Math.max(0, i - 50);
      const end = Math.min(t.length, i + q.length + 70);
      const prefix = start > 0 ? "…" : "";
      const suffix = end < t.length ? "…" : "";
      return prefix + t.slice(start, end) + suffix;
    }

    let searchTimer = null;
    let requestId = 0;
    let searchDismissed = false;
    let searchCore, corpus, loadingCorpus, semanticWorker, semanticReady = false;
    let semanticFailed = false;
    let semanticTimeout;
    let semanticStatus = "";
    let currentMatches = [];

    function showSearchStatus(message) {
      semanticStatus = message;
      searchStatus.textContent = searchInput.value.trim().length >= 2 ? message : "";
    }

    function semanticUnavailable() {
      semanticFailed = true;
      semanticReady = false;
      semanticWorker?.terminate();
      semanticWorker = null;
      window.clearTimeout(semanticTimeout);
      showSearchStatus(isFrench ? "Recherche par mots-clés disponible" : "Keyword search available");
    }

    function startSemanticSearch() {
      if (semanticWorker || semanticFailed || !corpus) return;
      try {
        semanticWorker = new Worker(new URL("search-worker.mjs", searchAssetBase), { type: "module" });
        semanticTimeout = window.setTimeout(semanticUnavailable, 180000);
        semanticWorker.onerror = semanticUnavailable;
        semanticWorker.onmessage = ({ data }) => {
          if (data.type === "status") {
            showSearchStatus(data.stage === "indexing"
              ? (isFrench ? `Préparation de la recherche… ${data.progress} %` : `Preparing search… ${data.progress}%`)
              : (isFrench ? "Chargement de la recherche sémantique…" : "Loading semantic search…"));
          } else if (data.type === "ready") {
            window.clearTimeout(semanticTimeout);
            semanticReady = true;
            showSearchStatus("");
            if (searchInput.value.trim().length >= 2) requestSemanticResults();
          } else if (data.type === "results" && data.id === requestId && searchInput.value.trim()) {
            showSearchStatus(isFrench ? "Résultats sémantiques et mots-clés" : "Semantic and keyword results");
            displayMatches(searchCore.rankDocuments(corpus.documents, searchInput.value.trim(), data.similarities));
          } else if (data.type === "error") semanticUnavailable();
        };
        semanticWorker.postMessage({ type: "init", index: corpus });
      } catch (_) { semanticUnavailable(); }
    }

    function requestSemanticResults() {
      if (!semanticReady || searchDismissed) return;
      showSearchStatus(isFrench ? "Recherche…" : "Searching…");
      semanticWorker.postMessage({ type: "search", id: requestId, query: searchInput.value.trim() });
    }

    async function loadSearch() {
      if (!loadingCorpus) loadingCorpus = (async () => {
        searchCore = await import(new URL("search-core.mjs", searchAssetBase));
        const response = await fetch(new URL(`search-index-${isFrench ? "fr" : "en"}.json`, searchAssetBase),
          { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error("Search index unavailable");
        const index = await response.json();
        if (!Array.isArray(index.documents) || !index.documents.length) throw new Error("Empty search index");
        corpus = index;
      })();
      return loadingCorpus;
    }

    function displayMatches(matches) {
      if (searchDismissed) return;
      const query = searchInput.value.trim();
      // Keep keyboard focus stable if semantic results arrive during navigation.
      const focusedIndex = [...results.querySelectorAll(".results-btn")].indexOf(document.activeElement);
      const focusedUrl = currentMatches[focusedIndex]?.url;
      currentMatches = matches;
      renderResults(matches.map(item => ({ ...item, snippet: makeSnippet(item.text, query) })), query);
      if (focusedIndex >= 0) {
        const buttons = results.querySelectorAll(".results-btn");
        (buttons[matches.findIndex(item => item.url === focusedUrl)] || searchInput).focus({ preventScroll: true });
      }
    }

    async function runSearch() {
      const id = ++requestId;
      const query = (searchInput.value || "").trim();
      searchWrap.classList.toggle("has-query", Boolean(query));
      searchStatus.textContent = query.length >= 2 ? semanticStatus : "";
      const active = sections.find(s => s.tabBtn.getAttribute("aria-selected") === "true") || sections[0];
      clearMarks(active.panel);
      if (!query) {
        currentMatches = [];
        renderResults([], "");
        return;
      }
      if (query.length >= 2) highlightInElement(active.panel, query);
      // Always supply local results, including offline/file:// and failed CDN loads.
      const localDocuments = sections.map((section, index) => ({
        title: section.title, text: section.panel.textContent || "", section: index,
        anchor: "", url: `#${section.key}`
      }));
      displayMatches(searchCore ? searchCore.rankDocuments(corpus?.documents || localDocuments, query)
        : localDocuments.filter(doc => (doc.title + " " + doc.text).toLowerCase().includes(query.toLowerCase())));
      try {
        await loadSearch();
        if (id !== requestId) return;
        displayMatches(searchCore.rankDocuments(corpus.documents, query));
        if (query.length >= 2) {
          startSemanticSearch();
          requestSemanticResults();
        }
      } catch (_) {
        if (id !== requestId) return;
        if (searchCore) displayMatches(searchCore.rankDocuments(localDocuments, query));
        semanticUnavailable();
      }
    }

    searchInput.addEventListener("input", () => {
      searchDismissed = false;
      results.classList.remove("is-open");
      ++requestId; // Invalidate pending work immediately, before the debounce runs.
      window.clearTimeout(searchTimer);
      if (!searchInput.value.trim()) void runSearch();
      else searchTimer = window.setTimeout(runSearch, 160);
    });

    searchWrap.addEventListener("keydown", (event) => {
      const buttons = [...results.querySelectorAll(".results-btn")];
      const index = buttons.indexOf(document.activeElement);
      if (event.key === "Escape") {
        searchDismissed = true;
        ++requestId;
        window.clearTimeout(searchTimer);
        results.classList.remove("is-open");
        searchInput.focus();
        event.preventDefault();
      } else if (["ArrowDown", "ArrowUp"].includes(event.key) && buttons.length && results.classList.contains("is-open")) {
        event.preventDefault();
        const next = event.key === "ArrowDown" ? (index + 1) % buttons.length : index <= 0 ? buttons.length - 1 : index - 1;
        buttons[next].focus();
      } else if (event.key === "Enter" && event.target === searchInput && currentMatches.length && results.classList.contains("is-open")) {
        event.preventDefault();
        buttons[0]?.click();
      }
    });

    searchClear.addEventListener("click", () => {
      searchDismissed = false;
      window.clearTimeout(searchTimer);
      searchInput.value = "";
      void runSearch();
      searchInput.focus();
    });

    // Initial active tab
    if (!activateHashTarget(window.location.hash, { updateHistory: false, scroll: Boolean(window.location.hash) })) {
      const initialIndex = Number.parseInt(main.dataset.initialSection || "0", 10);
      setActive(Number.isInteger(initialIndex) ? initialIndex : 0, { focus: false, highlightQuery: "" });
    }
  });
})();
