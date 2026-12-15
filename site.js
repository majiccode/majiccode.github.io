/* ==========================================================================
   CODEBASE — site behaviour
   Mobile nav, ambient canvas, terminal, command palette, blog list.
   No dependencies. Everything degrades gracefully.
   ========================================================================== */

(function () {
  "use strict";

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

  /* ------------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------------ */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/g, (c) => {
      return (
        {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[c] || c
      );
    });

  const pad = (n) => String(n).padStart(2, "0");

  function displayDate(iso) {
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso;
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(
      d.getFullYear()
    ).slice(-2)}`;
  }

  function longDate(iso) {
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  let postsPromise = null;
  function loadPosts() {
    if (!postsPromise) {
      postsPromise = fetch("blog/posts.json", { cache: "no-cache" })
        .then((r) => {
          if (!r.ok) throw new Error("manifest " + r.status);
          return r.json();
        })
        .then((data) => {
          const list = Array.isArray(data) ? data : data.posts || [];
          return list
            .slice()
            .sort((a, b) => String(b.date).localeCompare(String(a.date)));
        })
        .catch(() => []);
    }
    return postsPromise;
  }

  window.CB = {
    loadPosts,
    displayDate,
    longDate,
    escapeHtml,
    reduceMotion,
  };

  /* ------------------------------------------------------------------------
     Active navigation + current year
     ------------------------------------------------------------------------ */

  function markActiveNav() {
    const path = location.pathname.replace(/index\.html$/, "");
    const here = path.split("/").filter(Boolean).pop() || "home";

    $$(".site-nav a").forEach((link) => {
      const href = (link.getAttribute("href") || "").replace(/^\.\//, "");
      const key = href.replace(/\.html$/, "").replace(/\/$/, "");
      let match = false;

      if (key === "home" || key === "" || key === "index") {
        match = here === "home" || location.pathname === "/";
      } else if (key === "blog") {
        match = here === "blog" || here === "blog-post";
      } else {
        match = here === key;
      }

      if (match) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function fillYear() {
    $$("[data-year]").forEach((el) => {
      el.textContent = String(new Date().getFullYear());
    });
  }

  /* ------------------------------------------------------------------------
     Mobile navigation
     ------------------------------------------------------------------------ */

  function initMobileNav() {
    const toggle = $(".nav-toggle");
    const nav = $(".site-nav");
    if (!toggle || !nav) return;

    const close = () => {
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    };

    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });

    $$("a", nav).forEach((a) => a.addEventListener("click", close));

    document.addEventListener("click", (e) => {
      if (!nav.classList.contains("open")) return;
      if (nav.contains(e.target) || toggle.contains(e.target)) return;
      close();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 900) close();
    });
  }

  /* ------------------------------------------------------------------------
     Ambient canvas — drifting nodes and faint links
     ------------------------------------------------------------------------ */

  function initCanvas() {
    const canvas = document.createElement("canvas");
    canvas.id = "bg-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    let nodes = [];
    let raf = 0;
    let last = 0;
    let intensity = 1;
    let targetIntensity = 1;
    const pointer = { x: -9999, y: -9999 };

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.width = Math.floor(window.innerWidth * dpr);
      h = canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = window.innerWidth + "px";
      canvas.style.height = window.innerHeight + "px";

      const area = window.innerWidth * window.innerHeight;
      const max = window.innerWidth < 700 ? 26 : 64;
      const count = Math.max(16, Math.min(max, Math.round(area / 26000)));

      nodes = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.18 * dpr,
        vy: (Math.random() - 0.5) * 0.18 * dpr,
        r: (Math.random() * 1.4 + 0.6) * dpr,
        pulse: Math.random() * Math.PI * 2,
      }));
    }

    function draw(now) {
      raf = requestAnimationFrame(draw);
      if (now - last < 33) return;
      const dt = Math.min(now - last, 100);
      last = now;

      intensity += (targetIntensity - intensity) * 0.04;
      ctx.clearRect(0, 0, w, h);

      const linkDist = (window.innerWidth < 700 ? 120 : 155) * dpr;

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.x += n.vx * (dt / 33);
        n.y += n.vy * (dt / 33);
        n.pulse += 0.015;

        if (n.x < -20 || n.x > w + 20) n.vx *= -1;
        if (n.y < -20 || n.y > h + 20) n.vy *= -1;

        const dx = n.x - pointer.x;
        const dy = n.y - pointer.y;
        const pd = Math.hypot(dx, dy);
        if (pd < 130 * dpr && pd > 0.001) {
          n.x += (dx / pd) * 0.5;
          n.y += (dy / pd) * 0.5;
        }

        const glow = 0.5 + Math.sin(n.pulse) * 0.5;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(184, 255, 90, ${
          (0.18 + glow * 0.22) * intensity
        })`;
        ctx.fill();

        for (let j = i + 1; j < nodes.length; j++) {
          const m = nodes[j];
          const d = Math.hypot(n.x - m.x, n.y - m.y);
          if (d < linkDist) {
            ctx.beginPath();
            ctx.moveTo(n.x, n.y);
            ctx.lineTo(m.x, m.y);
            ctx.strokeStyle = `rgba(120, 200, 90, ${
              (1 - d / linkDist) * 0.09 * intensity
            })`;
            ctx.lineWidth = dpr * 0.6;
            ctx.stroke();
          }
        }
      }
    }

    resize();
    window.addEventListener("resize", resize);

    if (reduceMotion) {
      draw(0);
      cancelAnimationFrame(raf);
      return;
    }

    window.addEventListener("pointermove", (e) => {
      pointer.x = e.clientX * dpr;
      pointer.y = e.clientY * dpr;
    });
    window.addEventListener("pointerleave", () => {
      pointer.x = -9999;
      pointer.y = -9999;
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else if (!raf) {
        last = 0;
        raf = requestAnimationFrame(draw);
      }
    });

    raf = requestAnimationFrame(draw);

    window.CB.setMatrix = (on) => {
      targetIntensity = on ? 2.4 : 1;
    };
  }

  /* ------------------------------------------------------------------------
     Reveal on scroll
     ------------------------------------------------------------------------ */

  function initReveal() {
    const items = $$(".reveal");
    if (!items.length) return;

    if (reduceMotion || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in"));
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );

    items.forEach((el, i) => {
      el.style.transitionDelay = `${Math.min(i % 6, 5) * 55}ms`;
      io.observe(el);
    });
  }

  /* ------------------------------------------------------------------------
     Commands — shared by the inline terminal and command palette
     ------------------------------------------------------------------------ */

  const EMAIL = "pauladamscoding@gmail.com";
  const GITHUB = "https://github.com/majiccode";

  function nav(to) {
    if (!to) return;
    location.href = to;
  }

  const destinations = {
    home: "index.html",
    index: "index.html",
    work: "projects.html",
    projects: "projects.html",
    project: "projects.html",
    blog: "blog.html",
    writing: "blog.html",
    about: "about.html",
    contact: "contact.html",
    email: "contact.html",
    chiptune: "chiptune/",
    flock: "flock/",
    sheep: "flock/",
    github: GITHUB,
    indigoq: "https://majiccode.github.io/indigoQ/",
    oldskool: GITHUB + "/OldSkool",
    poker: GITHUB + "/poker",
    pry: GITHUB + "/pry",
  };

  const helpRows = [
    ["help", "show this list"],
    ["ls", "list the site"],
    ["work", "open selected work"],
    ["blog", "open the writing"],
    ["about", "who is this guy"],
    ["contact", "say hello"],
    ["chiptune", "open the synth"],
    ["flock", "open the sheep game"],
    ["github", "open the repos"],
    ["whoami", "short bio"],
    ["date", "local time"],
    ["matrix", "toggle the background"],
    ["clear", "clear the output"],
  ];

  const commands = {
    help() {
      return {
        lines: [
          "available commands:",
          ...helpRows.map(([k, d]) => `  ${k.padEnd(10)} ${d}`),
          "",
          "try: sudo, rm -rf /, coffee, echo <text>, open <target>",
        ],
      };
    },
    ls() {
      return {
        lines: [
          "drwxr-xr-x  projects/",
          "drwxr-xr-x  blog/",
          "drwxr-xr-x  chiptune/",
          "drwxr-xr-x  flock/",
          "-rw-r--r--  about.html",
          "-rw-r--r--  contact.html",
          "-rw-r--r--  style.css",
        ],
      };
    },
    whoami() {
      return {
        lines: [
          "paul adams — software engineer, demoscene survivor,",
          "maker of small machines. writing code since 1993.",
          "alias: majiccode / frenzy",
        ],
      };
    },
    date() {
      return { lines: [new Date().toString()] };
    },
    echo(arg) {
      return { lines: [arg || ""] };
    },
    clear() {
      return { clear: true };
    },
    sudo() {
      return {
        lines: ["nice try. this incident has been logged. probably."],
        tone: "warn",
      };
    },
    rm() {
      return {
        lines: ["permission denied: this is a workshop, not a sandbox."],
        tone: "err",
      };
    },
    coffee() {
      return { lines: ["brewing... decaf, because it is late. ☕"] };
    },
    matrix() {
      const on = !window.__matrixOn;
      window.__matrixOn = on;
      if (window.CB && window.CB.setMatrix) window.CB.setMatrix(on);
      return {
        lines: on
          ? ["wake up... following the green rabbit."]
          : ["back to subtle. the rabbit is asleep."],
        tone: "ok",
      };
    },
    theme() {
      return { lines: ["dark is the only mode. the light burns."], tone: "warn" };
    },
    email() {
      return {
        lines: [`${EMAIL}`, "opening contact page..."],
        tone: "ok",
        after: () => nav("contact.html"),
      };
    },
    open(arg) {
      const key = (arg || "").toLowerCase().trim();
      if (destinations[key]) {
        return {
          lines: [`opening ${key}...`],
          tone: "ok",
          after: () => nav(destinations[key]),
        };
      }
      return { lines: [`open: unknown target '${arg || ""}'`], tone: "err" };
    },
    cd(arg) {
      return commands.open(arg);
    },
  };

  Object.keys(destinations).forEach((key) => {
    if (commands[key]) return;
    commands[key] = () => ({
      lines: [`opening ${key}...`],
      tone: "ok",
      after: () => nav(destinations[key]),
    });
  });

  function runCommand(raw) {
    const input = String(raw || "").trim();
    if (!input) return { lines: [] };
    const [name, ...rest] = input.split(/\s+/);
    const key = name.toLowerCase();
    const cmd = commands[key];

    if (!cmd) {
      return {
        lines: [
          `command not found: ${name}`,
          "type 'help' to see what this machine can do.",
        ],
        tone: "err",
      };
    }

    try {
      return cmd(rest.join(" ")) || { lines: [] };
    } catch (err) {
      return { lines: ["something went sideways.", String(err)], tone: "err" };
    }
  }

  /* ------------------------------------------------------------------------
     Inline terminal
     ------------------------------------------------------------------------ */

  function initTerminal() {
    const form = $("#cli-form");
    const input = $("#cli-input");
    const output = $("#cli-output");
    if (!form || !input || !output) return;

    const history = [];
    let historyIndex = -1;

    function print(result) {
      if (result.clear) {
        output.textContent = "";
        output.classList.remove("show");
        return;
      }
      if (!result.lines || !result.lines.length) return;

      const block = document.createElement("div");
      block.className = "cli-block";
      if (result.tone) block.classList.add(result.tone);
      block.textContent = result.lines.join("\n");
      output.appendChild(block);
      output.classList.add("show");
      output.scrollTop = output.scrollHeight;

      if (result.after) setTimeout(result.after, 320);
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const value = input.value;
      if (!value.trim()) return;

      history.push(value);
      historyIndex = history.length;

      const echo = document.createElement("div");
      echo.className = "cli-block";
      echo.innerHTML = `<span class="ok">paul@codebase:~$</span> ${escapeHtml(
        value
      )}`;
      output.appendChild(echo);
      output.classList.add("show");

      print(runCommand(value));
      input.value = "";
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!history.length) return;
        historyIndex = Math.max(0, historyIndex - 1);
        input.value = history[historyIndex] || "";
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        historyIndex = Math.min(history.length, historyIndex + 1);
        input.value = history[historyIndex] || "";
      }
    });
  }

  /* ------------------------------------------------------------------------
     Command palette
     ------------------------------------------------------------------------ */

  function initPalette() {
    const items = [
      { k: "work", label: "Selected work", desc: "projects.html", run: () => nav("projects.html") },
      { k: "blog", label: "Writing", desc: "blog.html", run: () => nav("blog.html") },
      { k: "about", label: "About Paul", desc: "about.html", run: () => nav("about.html") },
      { k: "contact", label: "Contact", desc: "contact.html", run: () => nav("contact.html") },
      { k: "chiptune", label: "Chiptune workstation", desc: "chiptune/", run: () => nav("chiptune/") },
      { k: "flock", label: "Flock & Roll", desc: "flock/", run: () => nav("flock/") },
      { k: "github", label: "GitHub profile", desc: "external", run: () => window.open(GITHUB, "_blank", "noopener") },
      { k: "indigoq", label: "indigoQ", desc: "external", run: () => window.open("https://majiccode.github.io/indigoQ/", "_blank", "noopener") },
      { k: "email", label: "Email Paul", desc: EMAIL, run: () => { location.href = "mailto:" + EMAIL; } },
      { k: "matrix", label: "Toggle the matrix", desc: "ambient", run: () => runCommand("matrix") },
    ];

    const overlay = document.createElement("div");
    overlay.className = "cmd-overlay";
    overlay.id = "cmd-overlay";
    overlay.innerHTML = `
      <div class="cmd-box" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="cmd-input-row">
          <span class="prompt" aria-hidden="true">&gt;</span>
          <input class="cmd-input" id="cmd-input" type="text" autocomplete="off" spellcheck="false" placeholder="Jump to a page or run a command..." aria-label="Command palette input" />
          <span class="cmd-hint">esc</span>
        </div>
        <div class="cmd-list" id="cmd-list" role="listbox" aria-label="Commands"></div>
        <div class="cmd-foot">
          <span><kbd>&uarr;</kbd><kbd>&darr;</kbd> navigate</span>
          <span><kbd>enter</kbd> run</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const box = $(".cmd-box", overlay);
    const input = $("#cmd-input", overlay);
    const list = $("#cmd-list", overlay);
    let filtered = items.slice();
    let active = 0;

    function render() {
      const q = input.value.trim().toLowerCase();
      filtered = items.filter(
        (it) =>
          !q ||
          it.k.includes(q) ||
          it.label.toLowerCase().includes(q) ||
          it.desc.toLowerCase().includes(q)
      );
      active = Math.min(active, Math.max(0, filtered.length - 1));

      list.innerHTML = filtered.length
        ? filtered
            .map(
              (it, i) => `
          <button class="cmd-item" role="option" data-i="${i}" aria-selected="${
                i === active
              }">
            <span class="k">${escapeHtml(it.k)}</span>
            <span>${escapeHtml(it.label)}</span>
            <span class="d">${escapeHtml(it.desc)}</span>
          </button>`
            )
            .join("")
        : `<div class="cmd-item"><span class="k">404</span><span>No matches</span></div>`;

      $$(".cmd-item[data-i]", list).forEach((btn) => {
        btn.addEventListener("click", () => {
          const it = filtered[Number(btn.dataset.i)];
          close();
          if (it) it.run();
        });
      });
    }

    function setActive(i) {
      if (!filtered.length) return;
      active = (i + filtered.length) % filtered.length;
      $$(".cmd-item[data-i]", list).forEach((btn) => {
        btn.setAttribute(
          "aria-selected",
          String(Number(btn.dataset.i) === active)
        );
      });
      const current = $(`.cmd-item[data-i="${active}"]`, list);
      if (current) current.scrollIntoView({ block: "nearest" });
    }

    function open() {
      overlay.classList.add("open");
      input.value = "";
      active = 0;
      render();
      setTimeout(() => input.focus(), 30);
      document.documentElement.style.overflow = "hidden";
    }

    function close() {
      overlay.classList.remove("open");
      document.documentElement.style.overflow = "";
    }

    overlay.addEventListener("click", (e) => {
      if (!box.contains(e.target)) close();
    });

    input.addEventListener("input", () => {
      active = 0;
      render();
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive(active + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive(active - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const it = filtered[active];
        if (it) {
          close();
          it.run();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    });

    document.addEventListener("keydown", (e) => {
      const isTyping =
        e.target instanceof HTMLElement &&
        (e.target.tagName === "INPUT" ||
          e.target.tagName === "TEXTAREA" ||
          e.target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        overlay.classList.contains("open") ? close() : open();
      } else if (
        e.key === "/" &&
        !isTyping &&
        !overlay.classList.contains("open")
      ) {
        e.preventDefault();
        open();
      } else if (e.key === "Escape" && overlay.classList.contains("open")) {
        close();
      }
    });

    $$("[data-cmd-open]").forEach((btn) => {
      btn.addEventListener("click", open);
    });
  }

  /* ------------------------------------------------------------------------
     Blog list rendering (home + blog index)
     ------------------------------------------------------------------------ */

  function postRow(post, compact) {
    const tags = (post.tags || [])
      .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
      .join("");

    const href = `blog-post.html?p=${encodeURIComponent(post.file)}`;

    if (compact) {
      return `
        <li class="post-row">
          <a href="${href}">
            <span class="post-date">${displayDate(post.date)}</span>
            <span class="post-main">
              <span class="post-name">${escapeHtml(post.title)}</span>
              <span class="post-summary">${escapeHtml(post.summary || "")}</span>
              <span class="post-meta-line">
                <span>${escapeHtml(post.read || "")}</span>
                <span class="sep">/</span>
                <span>${(post.tags || []).map(escapeHtml).join(" · ")}</span>
              </span>
            </span>
            <span class="post-arrow" aria-hidden="true">↗</span>
          </a>
        </li>`;
    }

    return `
      <li class="post-row" data-tags="${(post.tags || [])
        .join(",")
        .toLowerCase()}">
        <a href="${href}">
          <span class="post-date">${displayDate(post.date)}</span>
          <span class="post-main">
            <span class="post-name">${escapeHtml(post.title)}</span>
            <span class="post-summary">${escapeHtml(post.summary || "")}</span>
            <span class="post-meta-line">
              <span>${escapeHtml(post.read || "")}</span>
              <span class="sep">/</span>
              ${tags}
            </span>
          </span>
          <span class="post-arrow" aria-hidden="true">↗</span>
        </a>
      </li>`;
  }

  async function initBlogLists() {
    const latest = $$("[data-blog-latest]");
    const full = $("#post-list");

    if (!latest.length && !full) return;

    const posts = await loadPosts();

    latest.forEach((el) => {
      const limit = Number(el.dataset.blogLatest) || 3;
      el.innerHTML = posts.length
        ? posts
            .slice(0, limit)
            .map((p) => postRow(p, true))
            .join("")
        : `<li class="post-row"><a href="blog.html"><span class="post-date">--.--.--</span><span class="post-main"><span class="post-name">Writing is warming up</span><span class="post-summary">The first post is on its way.</span></span><span class="post-arrow" aria-hidden="true">↗</span></a></li>`;
    });

    if (!full) return;

    full.classList.remove("loading");

    if (!posts.length) {
      full.innerHTML = `<li class="list-empty">No posts yet. Check back soon.</li>`;
      return;
    }

    full.innerHTML = posts.map((p) => postRow(p, false)).join("");

    const filterWrap = $("#blog-filter");
    if (!filterWrap) return;

    const tags = Array.from(
      new Set(posts.flatMap((p) => (p.tags || []).map((t) => t.toLowerCase())))
    ).sort();

    filterWrap.innerHTML =
      `<button class="filter-btn" data-tag="all" aria-pressed="true">all</button>` +
      tags
        .map(
          (t) =>
            `<button class="filter-btn" data-tag="${escapeHtml(
              t
            )}" aria-pressed="false">${escapeHtml(t)}</button>`
        )
        .join("");

    filterWrap.addEventListener("click", (e) => {
      const btn = e.target.closest(".filter-btn");
      if (!btn) return;
      const tag = btn.dataset.tag;

      $$(".filter-btn", filterWrap).forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );

      $$(".post-row", full).forEach((row) => {
        const rowTags = (row.dataset.tags || "").split(",");
        row.hidden = tag !== "all" && !rowTags.includes(tag);
      });
    });
  }

  /* ------------------------------------------------------------------------
     Project filters
     ------------------------------------------------------------------------ */

  function initProjectFilter() {
    const bar = $("#project-filter");
    const grid = $("#project-grid");
    const count = $("#project-count");
    if (!bar || !grid) return;

    const cards = $$(".project-card", grid);

    bar.addEventListener("click", (e) => {
      const btn = e.target.closest(".filter-btn");
      if (!btn) return;
      const filter = btn.dataset.filter;

      $$(".filter-btn", bar).forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );

      let shown = 0;
      cards.forEach((card) => {
        const tags = (card.dataset.tags || "").split(/\s+/);
        const visible = filter === "all" || tags.includes(filter);
        card.hidden = !visible;
        if (visible) shown++;
      });

      if (count) count.textContent = `${shown} shown`;
    });
  }

  /* ------------------------------------------------------------------------
     Copy buttons
     ------------------------------------------------------------------------ */

  function initCopy() {
    $$("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const value = btn.dataset.copy;
        try {
          await navigator.clipboard.writeText(value);
        } catch (err) {
          const ta = document.createElement("textarea");
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        const original = btn.textContent;
        btn.textContent = "copied";
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = original;
          btn.classList.remove("copied");
        }, 1600);
      });
    });
  }

  /* ------------------------------------------------------------------------
     Clock
     ------------------------------------------------------------------------ */

  function initClock() {
    const clock = $("#clock");
    if (!clock) return;
    const tick = () => {
      const d = new Date();
      clock.textContent = [d.getHours(), d.getMinutes(), d.getSeconds()]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
    };
    tick();
    setInterval(tick, 1000);
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */

  function boot() {
    markActiveNav();
    fillYear();
    initMobileNav();
    initCanvas();
    initReveal();
    initTerminal();
    initPalette();
    initBlogLists();
    initProjectFilter();
    initCopy();
    initClock();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
