/* ==========================================================================
   CODEBASE — blog post loader
   Fetches blog/blog-dd-mm-yy.html fragments, injects them into the shell,
   then adds a TOC, code copy buttons, image lightbox and reading progress.
   ========================================================================== */

(function () {
  "use strict";

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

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
    if (window.CB && window.CB.displayDate) return window.CB.displayDate(iso);
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso;
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(
      d.getFullYear()
    ).slice(-2)}`;
  }

  function longDate(iso) {
    if (window.CB && window.CB.longDate) return window.CB.longDate(iso);
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  async function loadPosts() {
    try {
      if (window.CB && window.CB.loadPosts) return await window.CB.loadPosts();
      const res = await fetch("blog/posts.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("manifest");
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.posts || [];
      return list
        .slice()
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    } catch (err) {
      return [];
    }
  }

  function deriveDate(file) {
    const m = /^blog-(\d{2})-(\d{2})-(\d{2})\.html$/i.exec(file || "");
    if (!m) return "";
    return `20${m[3]}-${m[2]}-${m[1]}`;
  }

  function slugify(text, used) {
    let slug = String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (!slug) slug = "section";
    let candidate = slug;
    let i = 2;
    while (used.has(candidate)) {
      candidate = `${slug}-${i++}`;
    }
    used.add(candidate);
    return candidate;
  }

  function setMeta(post, file) {
    document.title = `${post.title} — CODEBASE`;

    const desc = $('meta[name="description"]');
    if (desc && post.summary) desc.setAttribute("content", post.summary);

    const canonical = $('link[rel="canonical"]');
    if (canonical) {
      canonical.setAttribute(
        "href",
        `${location.origin}${location.pathname}?p=${encodeURIComponent(file)}`
      );
    }

    const dateEl = $("#post-date");
    if (dateEl) {
      dateEl.textContent = longDate(post.date) || displayDate(post.date) || "";
      dateEl.setAttribute("datetime", post.date || "");
    }

    const readEl = $("#post-read");
    if (readEl) readEl.textContent = post.read || "";

    const titleEl = $("#post-title");
    if (titleEl) titleEl.textContent = post.title || file;

    const summaryEl = $("#post-summary");
    if (summaryEl) {
      summaryEl.textContent = post.summary || "";
      if (!post.summary) summaryEl.hidden = true;
    }

    const tags = post.tags || [];
    const renderTags = (el) => {
      if (!el) return;
      el.innerHTML = tags.length
        ? tags
            .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
            .join("")
        : `<span class="chip">uncategorised</span>`;
    };
    renderTags($("#post-tags"));
    renderTags($("#post-tags-aside"));
  }

  function processMedia(body) {
    $$("img", body).forEach((img) => {
      img.loading = "lazy";
      img.decoding = "async";
    });

    $$("video", body).forEach((video) => {
      video.controls = true;
      video.setAttribute("playsinline", "");
    });
  }

  function processCode(body) {
    $$("pre", body).forEach((pre) => {
      if (pre.closest(".code-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "code-wrap";
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(pre);

      const btn = document.createElement("button");
      btn.className = "code-copy";
      btn.type = "button";
      btn.textContent = "copy";
      btn.setAttribute("aria-label", "Copy code to clipboard");
      wrap.appendChild(btn);

      btn.addEventListener("click", async () => {
        const text = pre.innerText;
        try {
          await navigator.clipboard.writeText(text);
        } catch (err) {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        btn.textContent = "copied";
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = "copy";
          btn.classList.remove("copied");
        }, 1600);
      });
    });
  }

  function buildTOC(body) {
    const toc = $("#toc");
    const tocCard = $(".toc-main");
    const headings = $$("h2, h3", body);

    if (!headings.length) {
      if (tocCard) tocCard.style.display = "none";
      return [];
    }

    const used = new Set();
    const links = [];

    headings.forEach((heading) => {
      if (!heading.id) heading.id = slugify(heading.textContent, used);
      else used.add(heading.id);

      const a = document.createElement("a");
      a.href = `#${heading.id}`;
      a.textContent = heading.textContent;
      a.className = heading.tagName === "H3" ? "depth-3" : "depth-2";
      toc.appendChild(a);
      links.push({ heading, link: a });
    });

    return links;
  }

  function runScripts(container) {
    $$("script", container).forEach((old) => {
      const script = document.createElement("script");
      Array.from(old.attributes).forEach((attr) => {
        script.setAttribute(attr.name, attr.value);
      });
      if (old.textContent) script.textContent = old.textContent;
      old.replaceWith(script);
    });
  }

  function setupScroll(links) {
    const bar = $("#reading-progress");
    let ticking = false;

    function update() {
      ticking = false;

      if (bar) {
        const doc = document.documentElement;
        const max = doc.scrollHeight - window.innerHeight;
        const progress = max > 0 ? window.scrollY / max : 0;
        bar.style.width = `${Math.min(1, Math.max(0, progress)) * 100}%`;
      }

      if (!links.length) return;

      const marker = window.scrollY + 140;
      let current = links[0];

      for (const item of links) {
        if (item.heading.offsetTop <= marker) current = item;
        else break;
      }

      links.forEach((item) => {
        item.link.classList.toggle("active", item === current);
      });
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    update();
  }

  function setupLightbox(body) {
    const overlay = document.createElement("div");
    overlay.className = "lightbox";
    overlay.innerHTML = `
      <button class="lb-close" type="button" aria-label="Close image">×</button>
      <div class="lb-inner">
        <img alt="">
        <div class="lb-caption"></div>
      </div>`;
    document.body.appendChild(overlay);

    const img = $("img", overlay);
    const caption = $(".lb-caption", overlay);
    const closeBtn = $(".lb-close", overlay);

    function open(src, alt, cap) {
      img.src = src;
      img.alt = alt || "";
      caption.textContent = cap || alt || "";
      overlay.classList.add("open");
      document.documentElement.style.overflow = "hidden";
    }

    function close() {
      overlay.classList.remove("open");
      document.documentElement.style.overflow = "";
      img.removeAttribute("src");
    }

    $$("img", body).forEach((source) => {
      source.addEventListener("click", () => {
        const fig = source.closest("figure");
        const cap = fig ? $("figcaption", fig) : null;
        open(
          source.currentSrc || source.src,
          source.alt,
          cap ? cap.textContent : source.alt
        );
      });
    });

    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.classList.contains("lb-inner")) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && overlay.classList.contains("open")) close();
    });
  }

  function setupPager(post, posts) {
    const pager = $("#post-pager");
    if (!pager) return;

    if (!posts.length) {
      pager.style.display = "none";
      return;
    }

    const index = posts.findIndex((p) => p.file === post.file);
    if (index < 0) {
      pager.style.display = "none";
      return;
    }

    const newer = posts[index - 1];
    const older = posts[index + 1];

    const card = (item, dir, cls) => {
      if (!item) {
        return `<div class="pager-card empty ${cls}"><span class="dir">${dir}</span><span class="t">—</span></div>`;
      }
      return `<a class="pager-card ${cls}" href="blog-post.html?p=${encodeURIComponent(
        item.file
      )}"><span class="dir">${dir}</span><span class="t">${escapeHtml(
        item.title
      )}</span></a>`;
    };

    pager.innerHTML =
      card(newer, "← newer", "prev") + card(older, "older →", "next");
  }

  function markReady() {
    const post = document.querySelector("article.post");
    if (post) post.classList.add("is-ready");
  }

  function showError(file, reason) {
    const body = $("#post-body");
    if (!body) return;
    const title = $("#post-title");
    if (title) title.textContent = "Post not found";
    const date = $("#post-date");
    if (date) date.textContent = "404";
    const read = $("#post-read");
    if (read) read.textContent = "";

    body.innerHTML = `
      <div class="post-error">
        <h2>Could not load this post</h2>
        <p>${escapeHtml(reason || "The file could not be fetched.")}</p>
        <p>Expected fragment: <code>blog/${escapeHtml(file || "blog-dd-mm-yy.html")}</code></p>
        <p><a href="blog.html">← back to all writing</a></p>
      </div>`;
    markReady();
  }

  async function boot() {
    const body = $("#post-body");
    if (!body) return;

    const params = new URLSearchParams(location.search);
    let file = params.get("p");
    const posts = await loadPosts();

    if (!file) {
      if (posts.length) {
        file = posts[0].file;
        const url = new URL(location.href);
        url.searchParams.set("p", file);
        history.replaceState(null, "", url);
      } else {
        showError("", "No post was specified.");
        return;
      }
    }

    if (!/^blog-[a-z0-9-]+\.html$/i.test(file)) {
      showError(file, "That post name is not valid.");
      return;
    }

    let html;
    try {
      const res = await fetch(`blog/${file}`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch (err) {
      showError(file, `The fragment could not be fetched (${err.message}).`);
      return;
    }

    let derivedTitle = "";
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const h1 = doc.querySelector("h1");
      if (h1) {
        derivedTitle = h1.textContent.trim();
        h1.remove();
      }
      html = doc.body.innerHTML;
    } catch (err) {
      /* keep the original markup if parsing fails */
    }

    let post = posts.find((p) => p.file === file);

    if (!post) {
      post = {
        file,
        title: derivedTitle || file.replace(/^blog-|\.html$/g, ""),
        date: deriveDate(file),
        summary: "",
        tags: [],
        read: "",
      };
    } else if (derivedTitle && !post.title) {
      post.title = derivedTitle;
    }

    body.innerHTML = html;

    if (!post.read) {
      const words = body.textContent.trim().split(/\s+/).filter(Boolean).length;
      post.read = `${Math.max(1, Math.round(words / 220))} min read`;
    }

    setMeta(post, file);
    processMedia(body);
    processCode(body);
    const links = buildTOC(body);
    runScripts(body);
    setupScroll(links);
    setupLightbox(body);
    setupPager(post, posts);
    markReady();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
