// Home page tag filter: a multi-select dropdown built from each card's tags.
// "any" groups are alternatives (Browser or Android); "all" groups narrow
// (3D and Gamepad). Groups are combined with AND. Selection is mirrored to
// ?tags= so a filtered view can be shared.
(() => {
  const TAG_GROUPS = [
    ["Type", "any", ["Web app"]],
    ["Platform", "any", ["Browser", "Desktop", "Android"]],
    ["Players", "any", ["Local co-op", "Local versus", "Async PvP"]],
    ["Genre", "all", ["Action RPG", "Arcade", "Brawler", "Autobattler", "Deckbuilder", "Tactics", "Tabletop", "Puzzle", "Idle", "Strategy"]],
    ["Features", "all", ["Cosy", "Turn-based", "3D", "Portrait", "Gamepad"]],
  ];

  const grid = document.querySelector(".grid");
  const root = document.querySelector(".tag-filter");
  if (!grid || !root) return;

  const menu = root.querySelector(".tag-menu");
  const panel = root.querySelector(".tag-panel");
  const badge = root.querySelector("[data-selected]");
  const activeList = root.querySelector(".active-tags");
  const clearButtons = document.querySelectorAll(".clear-tags");
  const noMatch = document.querySelector(".no-match");
  const counts = document.querySelectorAll("[data-count]");
  const unit = document.querySelector("[data-unit]");
  const shortcuts = root.querySelectorAll("[data-filter]");

  const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // Read tags off the cards and turn each chip into a toggle button.
  const cards = [...grid.querySelectorAll(".project")].map(el => {
    const tags = new Set();
    el.querySelectorAll(".stack li").forEach(li => {
      const name = li.textContent.trim();
      const key = slug(name);
      tags.add(key);
      li.textContent = "";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tag";
      b.dataset.tag = key;
      b.textContent = name;
      b.setAttribute("aria-pressed", "false");
      li.append(b);
    });
    return { el, tags };
  });

  // Build the groups, keeping only tags some card actually has. Tags missing
  // from TAG_GROUPS land in "Other" so a new tag never silently disappears.
  const known = new Set(TAG_GROUPS.flatMap(([, , t]) => t.map(slug)));
  const names = new Map();
  grid.querySelectorAll(".tag").forEach(b => names.set(b.dataset.tag, b.textContent));
  const other = [...names.keys()].filter(k => !known.has(k)).map(k => names.get(k)).sort();
  const groups = [...TAG_GROUPS, ["Other", "all", other]]
    .map(([label, mode, tags]) => [label, mode, tags.map(slug).filter(k => names.has(k))])
    .filter(([, , tags]) => tags.length);
  const groupOf = new Map(groups.flatMap(([label, , tags]) => tags.map(k => [k, label])));
  const modeOf = new Map(groups.map(([label, mode]) => [label, mode]));

  const boxes = new Map();
  groups.forEach(([label, , tags]) => {
    const set = document.createElement("fieldset");
    set.innerHTML = `<legend>${label}</legend>`;
    tags.forEach(k => {
      const row = document.createElement("label");
      row.innerHTML = `<input type="checkbox" value="${k}"><span>${names.get(k)}</span><span class="n"></span>`;
      boxes.set(k, row);
      set.append(row);
    });
    panel.append(set);
  });

  let selected = new Set(
    (new URLSearchParams(location.search).get("tags") || "").split(",").filter(k => names.has(k))
  );

  const matches = (card, sel) => {
    const byGroup = new Map();
    sel.forEach(k => {
      const g = groupOf.get(k);
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(k);
    });
    return [...byGroup].every(([g, keys]) =>
      modeOf.get(g) === "any" ? keys.some(k => card.tags.has(k)) : keys.every(k => card.tags.has(k)));
  };

  const render = () => {
    let shown = 0;
    cards.forEach(c => {
      const on = matches(c, selected);
      c.el.hidden = !on;
      shown += on;
    });
    counts.forEach(n => { n.textContent = shown; });
    unit.textContent = shown === 1 ? "project" : "projects";
    noMatch.hidden = shown > 0;
    shortcuts.forEach(button => {
      const key = button.dataset.filter;
      const active = key ? selected.size === 1 && selected.has(key) : selected.size === 0;
      button.setAttribute("aria-pressed", String(active));
    });

    // Each option counts the projects that have that tag and match every other
    // filter. In an "any" group its siblings are ignored, so Android counts
    // Android projects even while Browser is ticked.
    boxes.forEach((row, k) => {
      const input = row.querySelector("input");
      const g = groupOf.get(k);
      const rest = [...selected].filter(t => modeOf.get(g) !== "any" || groupOf.get(t) !== g);
      const n = cards.filter(c => c.tags.has(k) && matches(c, new Set(rest))).length;
      input.checked = selected.has(k);
      input.disabled = !input.checked && n === 0;
      row.querySelector(".n").textContent = n;
    });

    grid.querySelectorAll(".tag").forEach(b => b.setAttribute("aria-pressed", String(selected.has(b.dataset.tag))));

    activeList.replaceChildren(...[...selected].map(k => {
      const li = document.createElement("li");
      li.innerHTML = `<button type="button" class="tag" aria-pressed="true" data-tag="${k}" aria-label="Remove ${names.get(k)}">${names.get(k)} <span aria-hidden="true">&times;</span></button>`;
      return li;
    }));
    badge.hidden = selected.size === 0;
    badge.textContent = selected.size;
    clearButtons.forEach(b => { if (root.contains(b)) b.hidden = selected.size === 0; });

    const params = new URLSearchParams(location.search);
    params.delete("tags");
    const rest = params.toString();
    const query = [selected.size ? "tags=" + [...selected].join(",") : "", rest].filter(Boolean).join("&");
    history.replaceState(null, "", location.pathname + (query ? "?" + query : "") + location.hash);
  };

  const toggle = k => {
    selected.has(k) ? selected.delete(k) : selected.add(k);
    render();
  };

  panel.addEventListener("change", e => {
    if (e.target.matches("input")) toggle(e.target.value);
  });
  document.addEventListener("click", e => {
    // A shortcut starts a fresh filter. Card tags and the menu refine it.
    const shortcut = e.target.closest("[data-filter]");
    if (shortcut) {
      const key = shortcut.dataset.filter;
      selected = new Set(key ? [key] : []);
      render();
    }
    const tag = e.target.closest(".tag");
    if (tag && (grid.contains(tag) || activeList.contains(tag))) toggle(tag.dataset.tag);
    if (e.target.closest(".clear-tags")) { selected = new Set(); render(); }
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  render();
  root.hidden = false;
})();
