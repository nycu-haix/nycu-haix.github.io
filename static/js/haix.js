(() => {
  const DEFAULT_SOURCES = {
    peopleCsvUrl: "",
    publicationsCsvUrl: "",
    newsCsvUrl: "",
    researchCsvUrl: "",
    peopleLocalCsv: "/data/people.csv",
    publicationsLocalCsv: "/data/publications.csv",
    newsLocalCsv: "/data/news.csv",
    researchLocalCsv: "/data/research.csv"
  };

  const FALLBACK_PEOPLE_PHOTO = "/images/people/people-placeholder.webp";
  const FALLBACK_PAPER_THUMB = "/images/publications/paper-placeholder.webp";
  const LOCAL_PEOPLE_PHOTO_OVERRIDES = new Map([
    ["em", "/images/people/em.webp"],
    ["hsin", "/images/people/hsin.webp"],
    ["kellychen", "/images/people/kellychen.webp"],
    ["ray", "/images/people/ray.webp"],
    ["shangjung", "/images/people/shangjung.webp"],
    ["sky", "/images/people/sky.webp"]
  ]);
  const CONTEST_AWARD_PUBLICATION_KEYS = new Set(["omniobserve", "longtermrms", "urop2026-omniobserve", "urop2026-longtermrms"]);
  const CONTEST_AWARD_NOTE = "Honorable Mention · NYCU CS Undergraduate Project Contest, Spring 2026";
  const OMNIOBSERVE_PUBLICATION_KEYS = new Set(["omniobserve", "urop2026-omniobserve"]);
  const OMNIOBSERVE_VIDEO_URL = "https://youtu.be/l1eS5ZlEzFM";
  const PEOPLE_LIST_PATH = cleanPeopleListPath(document.body ? document.body.dataset.peopleRootPath : "") || "/people/";
  const FEED_TIMEOUT_MS = 8000;

  const byId = (id) => document.getElementById(id);
  const peopleContainer = byId("people-list");
  const publicationsContainer = byId("publications-list");
  const publicationArchive = byId("publication-archive");
  const newsContainer = byId("news-list");
  const standingNewsContainer = byId("standing-news");
  const researchContainer = byId("research-list");
  const peopleFilter = byId("people-filter");
  const peopleModal = byId("people-modal");
  const peopleModalCloseButton = peopleModal ? peopleModal.querySelector(".people-modal__close") : null;
  const profilePage = document.querySelector("[data-profile]");
  const notFoundPage = document.querySelector("[data-not-found]");

  const peopleByUsername = new Map();
  const peopleByAlias = new Map();
  const peopleByName = new Map();
  const publicationsByUsername = new Map();
  const builtPeopleOrder = new Map();
  const defaultDocumentTitle = document.title;
  const topicLabels = readTopicLabels();
  const peopleFilterState = { query: "", topic: "", expanded: false };
  const liveFeeds = new Set();
  let peopleChanged = false;
  let publicationRows = null;
  let openProfileSignature = "";
  let applyPublicationFilter = () => {};

  if (peopleContainer) {
    peopleContainer.querySelectorAll("[data-username]").forEach((card, index) => {
      builtPeopleOrder.set(card.dataset.username, index);
    });
  }

  setupPublicationFilter();
  setupPeopleFilter();
  setupPeopleModal();
  holdAnchor(loadFeeds());

  // Late fonts and live rows change the height of everything above a #target.
  // Keep the target in place until the page has settled, unless the reader
  // has started to move, or the browser is restoring an earlier position.
  function holdAnchor(feedsSettled) {
    const [navigation] = performance.getEntriesByType("navigation");
    const readerInput = ["wheel", "touchstart", "pointerdown", "keydown"];
    let holding = !navigation || navigation.type === "navigate";

    const align = () => {
      const target = location.hash.length > 1 ? byId(safeDecodeURIComponent(location.hash.slice(1))) : null;
      if (holding && target) {
        target.scrollIntoView({ behavior: "instant", block: "start" });
      }
    };
    const release = () => {
      holding = false;
    };
    // Following a link to a place on this page asks for that place again.
    const follow = (event) => {
      const link = event.target.closest("a[href]");
      if (link && link.hash && link.pathname === location.pathname && link.host === location.host && !isModifiedClick(event)) {
        holding = true;
      }
    };

    const observer = new ResizeObserver(align);
    observer.observe(document.body);
    readerInput.forEach((type) => window.addEventListener(type, release, { capture: true, passive: true }));
    document.addEventListener("click", follow);

    const loaded = new Promise((resolve) => {
      if (document.readyState === "complete") {
        resolve();
      } else {
        window.addEventListener("load", resolve, { once: true });
      }
    });
    Promise.all([loaded, feedsSettled])
      .then(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }))
      .then(() => document.fonts.ready) // live rows can request more glyphs
      .then(() => {
        align();
        observer.disconnect();
        readerInput.forEach((type) => window.removeEventListener(type, release, true));
        document.removeEventListener("click", follow);
      });
  }

  // Second-language names for topic tags, maintained in data/topic_labels.json.
  function readTopicLabels() {
    try {
      return JSON.parse(byId("topic-labels").textContent);
    } catch (_error) {
      return {};
    }
  }

  function appendTopicLabel(container, topic) {
    container.append(markLanguage(buildText("span", "", topic.label), topic.label));
    const gloss = topicLabels[topic.key];
    if (gloss) {
      container.append(" ", buildText("span", "topic__gloss", gloss));
    }
  }

  // Every page ships with its content already rendered. The CSV saved with the
  // build feeds the interactive parts; the live sheet only re-renders a list
  // when it actually differs, so a slow or missing sheet never blanks the page.
  async function loadFeeds() {
    const needsPeople = Boolean(peopleContainer || publicationsContainer || publicationArchive || profilePage || notFoundPage);
    const needsPublications = Boolean(publicationsContainer || publicationArchive || peopleModal || profilePage);
    if (!needsPeople && !newsContainer && !researchContainer) {
      return true;
    }

    const sources = await loadSources();
    const feeds = [];

    const people = needsPeople ? openFeed(sources, "people") : null;
    const publications = needsPublications ? openFeed(sources, "publications") : null;

    if (people) {
      feeds.push(followFeed(people, usePeople, [peopleContainer, profilePage, notFoundPage]));
    }
    if (publications) {
      const peopleSaved = people ? people.savedUsed : null;
      const peopleSettled = people ? people.settled : null;
      feeds.push(followFeed(publications, usePublications, [publicationsContainer, publicationArchive], peopleSaved, peopleSettled));
    }
    if (newsContainer) {
      feeds.push(followFeed(openFeed(sources, "news"), useNews, [newsContainer]));
    }
    if (researchContainer) {
      feeds.push(followFeed(openFeed(sources, "research"), useResearch, [researchContainer]));
    }

    const results = await Promise.all(feeds);
    const allLive = results.every(Boolean);
    syncPeopleModalFromLocation(true);
    renderFeedNotice(allLive);
    return allLive;
  }

  function openFeed(sources, name) {
    const saved = fetchCsv(cleanUrl(sources[`${name}LocalCsv`]) || DEFAULT_SOURCES[`${name}LocalCsv`]);
    const remoteUrl = cleanUrl(sources[`${name}CsvUrl`]);
    const feed = { name, saved, live: remoteUrl ? fetchCsv(remoteUrl) : saved };
    feed.savedUsed = new Promise((resolve) => { feed.markSavedUsed = resolve; });
    feed.settled = new Promise((resolve) => { feed.markSettled = resolve; });
    return feed;
  }

  async function followFeed(feed, use, containers, afterSaved, afterSettled) {
    const mark = (state) => containers.forEach((node) => { if (node) node.dataset.feedState = state; });
    mark("pending");

    const saved = await feed.saved;
    await afterSaved;
    // A retry must not swap newer live rows for the saved ones.
    if (saved !== null && !liveFeeds.has(feed.name)) {
      use(parseCsv(saved), false);
    }
    feed.markSavedUsed();

    const live = await feed.live;
    await afterSettled;
    if (live !== null && normalizeCsvText(live) !== normalizeCsvText(saved)) {
      use(parseCsv(live), true);
    }
    if (live !== null) {
      liveFeeds.add(feed.name);
    }
    feed.markSettled();
    mark(live === null ? "saved" : "ready");
    return live !== null;
  }

  function normalizeCsvText(text) {
    return String(text || "").replace(/\r\n?/g, "\n").trim();
  }

  // Resolves to the CSV text, or null when the source is unreachable, slow or empty.
  async function fetchCsv(url) {
    if (!url) {
      return null;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
    try {
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      const text = response.ok ? await response.text() : "";
      return text.trim() && !/^\s*<(!doctype|html)/i.test(text) ? text : null;
    } catch (_error) {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  function usePeople(rows, changed) {
    const people = rows
      .map((row, index) => normalizePeople(row, index))
      .filter((item) => item.name);

    ensureUniquePeopleUsernames(people);
    people.sort(comparePeople);
    cachePeople(people);

    if (peopleContainer && changed) {
      renderPeople(people);
    }
    if (peopleFilter) {
      renderPeopleTopics(people);
      applyPeopleFilter();
    }
    if (changed) {
      refreshJoin(people);
      peopleChanged = true;
      if (publicationRows) {
        usePublications(publicationRows, true); // author links depend on the member list
      }
    }
    if (notFoundPage) {
      explainMissingPage(people);
    }
    syncPeopleModalFromLocation(changed);
  }

  function usePublications(rows, rowsChanged) {
    const changed = rowsChanged || peopleChanged;
    publicationRows = rows;
    const publications = rows
      .map((row) => normalizePublication(row))
      .filter((item) => item.title);

    publications.sort((a, b) => (b.yearNum || 0) - (a.yearNum || 0));
    cachePublicationParticipation(publications);

    if (publicationsContainer && changed) {
      renderPublications(publications);
    }
    if (publicationArchive && changed) {
      renderPublicationArchive(publications);
    }
    if (profilePage && changed) {
      refreshProfilePage();
    }
    refreshOpenPeopleModal();
  }

  function useNews(rows, changed) {
    if (!changed) {
      return;
    }

    const newsItems = rows
      .map((row) => normalizeNews(row))
      .filter((item) => item.title || item.content);

    newsItems.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    renderNews(newsItems);
  }

  function useResearch(rows, changed) {
    if (!changed) {
      return;
    }

    const researchItems = rows
      .map((row) => normalizeResearch(row))
      .filter((item) => item.topic || item.description);

    researchItems.sort(compareResearch);
    renderResearch(researchItems);
  }

  async function loadSources() {
    try {
      const response = await fetch("/data/sources.json", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const parsed = await response.json();
      return {
        ...DEFAULT_SOURCES,
        ...parsed
      };
    } catch (_error) {
      return DEFAULT_SOURCES;
    }
  }

  function parseCsv(input) {
    const rows = [];
    let row = [];
    let value = "";
    let i = 0;
    let inQuotes = false;

    while (i < input.length) {
      const char = input[i];

      if (inQuotes) {
        if (char === '"' && input[i + 1] === '"') {
          value += '"';
          i += 2;
          continue;
        }

        if (char === '"') {
          inQuotes = false;
          i += 1;
          continue;
        }

        value += char;
        i += 1;
        continue;
      }

      if (char === '"') {
        inQuotes = true;
        i += 1;
        continue;
      }

      if (char === ",") {
        row.push(value.trim());
        value = "";
        i += 1;
        continue;
      }

      if (char === "\n") {
        row.push(value.trim());
        rows.push(row);
        row = [];
        value = "";
        i += 1;
        continue;
      }

      if (char === "\r") {
        i += 1;
        continue;
      }

      value += char;
      i += 1;
    }

    if (value.length > 0 || row.length > 0) {
      row.push(value.trim());
      rows.push(row);
    }

    if (!rows.length) {
      return [];
    }

    const headers = rows[0].map((header) => normalizeHeader(header));

    return rows.slice(1).map((cells) => {
      const entry = {};
      headers.forEach((header, index) => {
        if (!header) {
          return;
        }

        entry[header] = (cells[index] || "").trim();
      });
      return entry;
    });
  }

  function normalizeHeader(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
  }

  function normalizePeople(row, index) {
    const email = pick(row, "email", "mail", "e_mail", "e-mail");
    const explicitPhoto = pick(row, "photo", "photo_url", "image");
    const description = pick(row, "description", "bio", "intro");
    const profileMarkdown = pick(row, "profile_markdown", "profile_md", "markdown", "profile", "about");
    const name = pick(row, "name", "student", "student_name");
    const username = buildPeopleUsername(
      pick(row, "username", "user", "slug"),
      name,
      email,
      index
    );

    return {
      name,
      degree: pick(row, "degree", "program", "group"),
      year: pick(row, "year", "grade", "ms_year"),
      role: pick(row, "role", "position"),
      email,
      github: cleanUrl(pick(row, "github", "github_page", "github_url")),
      orcid: normalizeOrcidUrl(pick(row, "orcid", "orcid_url")),
      scholar: cleanUrl(pick(row, "scholar", "scholar_url", "google_scholar", "google_scholar_url")),
      website: cleanUrl(pick(row, "website", "personal_website", "homepage", "site", "personal_site")),
      photo: resolvePeoplePhoto(explicitPhoto, username),
      description,
      tags: parsePeopleTags(pick(row, "tags", "tag", "labels", "interests")),
      profileMarkdown,
      username
    };
  }

  function parsePeopleTags(value) {
    const tokens = String(value || "")
      .split(/[;,|/、，]+/)
      .map((item) => item.trim())
      .filter(Boolean);

    const seen = new Set();
    const tags = [];

    tokens.forEach((token) => {
      const key = normalizePeopleTagKey(token);
      if (!key || seen.has(key)) {
        return;
      }

      seen.add(key);
      tags.push({
        key,
        label: token
      });
    });

    return tags;
  }

  function normalizePeopleTagKey(value) {
    return String(value || "")
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function buildPeopleUsername(explicitUsername, name, email, index) {
    const explicit = slugifyUsername(explicitUsername);
    if (explicit) {
      return explicit;
    }

    const fromName = slugifyUsername(name);
    if (fromName) {
      return fromName;
    }

    const emailLocal = String(email || "").split("@")[0];
    const fromEmail = slugifyUsername(emailLocal);
    if (fromEmail) {
      return fromEmail;
    }

    return `people-${index + 1}`;
  }

  function slugifyUsername(value) {
    const normalized = String(value || "")
      .trim()
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    return normalized.slice(0, 64);
  }

  function ensureUniquePeopleUsernames(people) {
    const seen = new Set();

    people.forEach((people) => {
      const base = slugifyUsername(people.username) || "people";
      let candidate = base;
      let serial = 2;

      while (seen.has(candidate)) {
        candidate = `${base}-${serial}`;
        serial += 1;
      }

      people.username = candidate;
      seen.add(candidate);
    });
  }

  function cachePeople(people) {
    peopleByUsername.clear();
    peopleByAlias.clear();
    peopleByName.clear();

    people.forEach((person) => {
      if (!person || !person.username) {
        return;
      }

      peopleByUsername.set(person.username, person);
      registerPeopleAliases(person);
    });
  }

  function registerPeopleAliases(people) {
    if (!people || !people.username) {
      return;
    }

    const aliases = new Set();
    aliases.add(people.username);
    aliases.add(slugifyUsername(people.name));

    const nameKey = normalizeNameKey(people.name);
    if (nameKey && !peopleByName.has(nameKey)) {
      peopleByName.set(nameKey, people);
    }

    const emailLocal = String(people.email || "").split("@")[0];
    const emailSlug = slugifyUsername(emailLocal);
    if (emailSlug) {
      aliases.add(emailSlug);
      aliases.add(slugifyUsername(emailLocal.split(/[._-]/)[0]));
    }

    aliases.forEach((alias) => {
      if (!alias || peopleByAlias.has(alias)) {
        return;
      }
      peopleByAlias.set(alias, people);
    });
  }

  function normalizeNameKey(value) {
    return String(value || "")
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function resolvePeoplePhoto(explicitPhoto, username) {
    const cleanedPhoto = cleanUrl(explicitPhoto);
    const normalizedUsername = slugifyUsername(username);
    const localOverride = LOCAL_PEOPLE_PHOTO_OVERRIDES.get(normalizedUsername) || "";

    if (localOverride && (!cleanedPhoto || /^https?:\/\//i.test(cleanedPhoto))) {
      return localOverride;
    }

    if (cleanedPhoto) {
      return normalizeLocalImagePath(cleanedPhoto);
    }

    return FALLBACK_PEOPLE_PHOTO;
  }

  function normalizeLocalImagePath(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }
    if (cleaned === "/images/people/people-placeholder.svg") {
      return FALLBACK_PEOPLE_PHOTO;
    }
    if (cleaned === "/images/publications/paper-placeholder.svg") {
      return FALLBACK_PAPER_THUMB;
    }
    if (/^https?:\/\//i.test(cleaned) || cleaned.startsWith("//")) {
      return cleaned;
    }
    return cleaned.replace(/\.(?:jpe?g|png)(?=$|[?#])/i, ".webp");
  }

  function normalizeOrcidUrl(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }

    if (/^\d{4}-\d{4}-\d{4}-[\dXx]{4}$/.test(cleaned)) {
      return `https://orcid.org/${cleaned.toUpperCase()}`;
    }

    return cleaned;
  }

  function comparePeople(a, b) {
    const orderA = roleWeight(a.role || a.degree);
    const orderB = roleWeight(b.role || b.degree);

    if (orderA !== orderB) {
      return orderA - orderB;
    }

    const yearA = peopleYearRank(a.year);
    const yearB = peopleYearRank(b.year);
    if (yearA !== yearB) {
      return yearA - yearB;
    }

    const builtA = builtPeopleOrder.get(a.username);
    const builtB = builtPeopleOrder.get(b.username);
    if (builtA !== undefined && builtB !== undefined) {
      return builtA - builtB;
    }

    return comparePeopleName(a.name, b.name);
  }

  function peopleYearRank(yearValue) {
    const raw = String(yearValue || "").trim();
    if (!raw) {
      return Number.POSITIVE_INFINITY;
    }

    const yearMatch = raw.match(/\d{4}/);
    if (yearMatch) {
      return Number.parseInt(yearMatch[0], 10);
    }

    const numberMatch = raw.match(/\d+/);
    if (numberMatch) {
      return Number.parseInt(numberMatch[0], 10);
    }

    return Number.POSITIVE_INFINITY;
  }

  function roleWeight(role) {
    const normalized = String(role || "").toLowerCase();
    const roleText = String(role || "");

    if (
      normalized.includes("pi") ||
      normalized.includes("faculty") ||
      normalized.includes("prof") ||
      roleText.includes("教師") ||
      roleText.includes("教授")
    ) {
      return 0;
    }

    if (normalized.includes("master") || normalized.includes("ms") || roleText.includes("碩士")) {
      return 1;
    }

    if (
      normalized.includes("undergrad") ||
      normalized.includes("bachelor") ||
      roleText.includes("大學部") ||
      roleText.includes("學士")
    ) {
      return 2;
    }

    if (normalized.includes("phd") || roleText.includes("博士")) {
      return 3;
    }

    return 9;
  }

  function comparePeopleName(nameA, nameB) {
    const textA = String(nameA || "").trim();
    const textB = String(nameB || "").trim();

    const scriptA = peopleNameScriptRank(textA);
    const scriptB = peopleNameScriptRank(textB);
    if (scriptA !== scriptB) {
      return scriptA - scriptB;
    }

    if (scriptA === 0) {
      return textA.localeCompare(textB, "en", { sensitivity: "base" });
    }

    return textA.localeCompare(textB, "zh-Hant");
  }

  function peopleNameScriptRank(name) {
    const firstChar = String(name || "").charAt(0);
    if (!firstChar) {
      return 2;
    }

    if (/[A-Za-z]/.test(firstChar)) {
      return 0;
    }

    if (/[\u3400-\u9fff]/.test(firstChar)) {
      return 1;
    }

    return 2;
  }

  function normalizeResearch(row) {
    const orderText = pick(row, "order", "sort", "rank", "index");
    const orderNum = Number.parseInt(orderText, 10);

    return {
      topic: pick(row, "topic", "title", "area", "name"),
      description: pick(row, "description", "details", "content", "summary"),
      orderNum: Number.isFinite(orderNum) ? orderNum : Number.POSITIVE_INFINITY
    };
  }

  function compareResearch(a, b) {
    if (a.orderNum !== b.orderNum) {
      return a.orderNum - b.orderNum;
    }

    const textA = a.topic || a.description;
    const textB = b.topic || b.description;
    return String(textA).localeCompare(String(textB), "zh-Hant");
  }

  function normalizePublication(row) {
    const yearText = pick(row, "year", "publication_year");
    const yearNum = Number.parseInt(yearText, 10);
    const doiRaw = pick(row, "doi", "doi_url");
    const pdf = cleanUrl(pick(row, "pdf", "pdf_url"));
    const title = pick(row, "title");
    const proceedings = pick(row, "proceedings", "venue", "journal");
    const key = normalizePublicationKey(pick(row, "key", "slug", "id", "publication_key", "project_key"), title, pdf);
    const award = pick(row, "award", "note") || inferPublicationAward(key);
    const video = cleanUrl(pick(row, "video", "video_url", "youtube", "youtube_url", "demo", "demo_url")) || inferPublicationVideo(key);

    return {
      key,
      title,
      authors: pick(row, "authors"),
      authorUsernames: pick(row, "author_usernames", "author_slugs", "author_profiles", "people_usernames"),
      proceedings,
      year: yearText,
      yearNum: Number.isFinite(yearNum) ? yearNum : 0,
      doi: normalizeDoiUrl(doiRaw),
      thumbnail: normalizePublicationThumbnail(pick(row, "thumbnail", "thumbnail_url", "image"), pdf),
      pdf,
      website: cleanUrl(pick(row, "website", "url", "link")),
      video,
      award,
      category: normalizePublicationCategory(pick(row, "category", "type", "pub_type"))
    };
  }

  function inferPublicationThumbnail(pdf) {
    const value = cleanUrl(pdf);
    if (!value) {
      return FALLBACK_PAPER_THUMB;
    }

    let pathname = value;
    try {
      pathname = new URL(value, window.location.origin).pathname;
    } catch (_error) {
      pathname = value.split("?")[0].split("#")[0];
    }

    const filename = pathname.split("/").filter(Boolean).pop() || "";
    const stem = filename.replace(/\.[^.]+$/, "");
    if (!stem) {
      return FALLBACK_PAPER_THUMB;
    }

    return `/images/publications/${encodeURIComponent(stem)}.webp`;
  }

  function normalizePublicationThumbnail(explicitThumbnail, pdf) {
    const cleaned = cleanUrl(explicitThumbnail);
    if (cleaned) {
      return normalizeLocalImagePath(cleaned);
    }
    return inferPublicationThumbnail(pdf);
  }

  function normalizePublicationKey(explicitKey, title, pdf) {
    if (cleanUrl(explicitKey)) {
      return slugifyKey(explicitKey);
    }

    const pdfStem = cleanUrl(pdf)
      .split("?")[0]
      .split("#")[0]
      .split("/")
      .filter(Boolean)
      .pop()
      ?.replace(/\.[^.]+$/, "") || "";
    if (pdfStem) {
      return slugifyKey(pdfStem);
    }

    return slugifyKey(title);
  }

  function slugifyKey(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function inferPublicationAward(key) {
    if (publicationKeyMatches(key)) {
      return CONTEST_AWARD_NOTE;
    }
    return "";
  }

  function inferPublicationVideo(key) {
    if (OMNIOBSERVE_PUBLICATION_KEYS.has(String(key || "").trim().toLowerCase())) {
      return OMNIOBSERVE_VIDEO_URL;
    }
    return "";
  }

  function publicationKeyMatches(key) {
    return CONTEST_AWARD_PUBLICATION_KEYS.has(String(key || "").trim().toLowerCase());
  }

  function normalizePublicationCategory(value) {
    const normalized = String(value || "").trim().toLowerCase();
    if (["late-breaking", "late breaking", "lbw", "latebreaking", "poster", "demo", "workshop"].includes(normalized)) {
      return "late-breaking";
    }
    return "";
  }

  function normalizeNews(row) {
    const dateRaw = pick(row, "date", "time", "datetime", "published_at", "published");
    const timestamp = parseTimestamp(dateRaw);

    return {
      dateRaw,
      timestamp,
      dateDisplay: formatNewsDate(dateRaw, timestamp),
      title: pick(row, "title", "headline"),
      content: pick(row, "content", "body", "description", "text"),
      linkUrl: toSafeExternalUrl(pick(row, "link_url", "link", "url", "website")),
      linkText: pick(row, "link_text", "link_label")
    };
  }

  function parseTimestamp(value) {
    if (!value) {
      return 0;
    }

    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function formatNewsDate(raw, timestamp) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(raw || "").trim())) {
      return String(raw).trim();
    }

    if (!timestamp) {
      return raw || "";
    }

    const date = new Date(timestamp);
    const pad = (number) => String(number).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function normalizeDoiUrl(doi) {
    if (!doi) {
      return "";
    }

    if (doi.startsWith("http://") || doi.startsWith("https://")) {
      return doi;
    }

    return `https://doi.org/${doi}`;
  }

  function pick(row, ...keys) {
    for (const key of keys) {
      const value = row[key];
      if (value !== undefined && String(value).trim() !== "") {
        return normalizeApostrophes(String(value).trim());
      }
    }

    return "";
  }

  function normalizeApostrophes(value) {
    return String(value || "")
      .replace(/\u2018/g, "'")
      .replace(/\u2019/g, "'")
      .replace(/\u02BC/g, "'")
      .replace(/\uFF07/g, "'");
  }

  function cleanUrl(value) {
    return String(value || "").trim();
  }

  function renderPeople(people) {
    const focused = peopleContainer.contains(document.activeElement)
      ? document.activeElement.closest("[data-username]")
      : null;

    if (!people.length) {
      peopleContainer.replaceChildren(buildNote("No members are listed yet."));
      return;
    }

    const sections = buildPeopleSections(people).map((section) => {
      const element = document.createElement("section");
      element.className = `people-section people-section--${section.key}`;

      const heading = document.createElement("h2");
      heading.id = `people-section-${section.key}`;
      heading.className = "people-section-title";
      const count = document.createElement("span");
      count.className = "people-section-count";
      count.textContent = section.people.length;
      heading.append(`${section.title} `, count);
      element.setAttribute("aria-labelledby", heading.id);

      const grid = document.createElement("div");
      grid.className = "people-section-grid";
      grid.append(...section.people.map((person) => buildPeopleCard(person, section)));

      element.append(heading, grid);
      return element;
    });

    peopleContainer.replaceChildren(...sections);

    if (focused) {
      const card = findPeopleCard(focused.dataset.username);
      if (card) {
        card.querySelector(".people-open-name").focus({ preventScroll: true });
      }
    }
  }

  // The homepage email button and group counts, from the same live rows as People.
  function refreshJoin(people) {
    const contact = byId("join-contact");
    const groups = byId("join-groups");
    if (!contact || !groups) {
      return;
    }

    const sections = buildPeopleSections(people);
    const advisorSection = sections.find((section) => section.key === "advisor");
    const advisors = advisorSection ? advisorSection.people : [];
    const advisor = advisors.find((person) => person.username === contact.dataset.username) || advisors[0];
    const address = advisor ? toSafeMailto(advisor.email) : "";
    // No usable address in the live sheet: hide the button rather than keep an old one.
    contact.hidden = !address;
    contact.querySelector("a").href = address || "#join";

    groups.replaceChildren(...sections.filter((section) => section.key !== "alumni").map((section) => {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = `${PEOPLE_LIST_PATH}#people-section-${section.key}`;
      link.textContent = section.title;
      row.append(link, ` ${section.people.length}`);
      return row;
    }));
  }

  function findPeopleCard(username) {
    return peopleContainer
      ? Array.from(peopleContainer.querySelectorAll("[data-username]")).find((card) => card.dataset.username === username)
      : null;
  }

  function buildPeopleSections(people) {
    const sections = [
      { key: "advisor", title: "Advisor", search: "指導教授 教師", people: [] },
      { key: "master", title: "Master Students", search: "碩士生", people: [] },
      { key: "undergraduate", title: "Undergraduate Students", search: "大學部 大學生 學士生", people: [] },
      { key: "other", title: "Other Members", search: "", people: [] },
      { key: "alumni", title: "Alumni", search: "校友 畢業生", people: [] }
    ];
    const sectionByKey = new Map(sections.map((section) => [section.key, section]));

    people.forEach((person) => {
      const section = sectionByKey.get(peopleSectionKey(person)) || sectionByKey.get("other");
      section.people.push(person);
    });

    return sections.filter((section) => section.people.length);
  }

  function peopleSectionKey(people) {
    const normalized = `${people.role || ""} ${people.degree || ""}`.toLowerCase();
    const roleText = `${people.role || ""} ${people.degree || ""}`;

    if (normalized.includes("alumni")) return "alumni";

    if (
      normalized.includes("pi") ||
      normalized.includes("advisor") ||
      normalized.includes("faculty") ||
      normalized.includes("prof") ||
      roleText.includes("教師") ||
      roleText.includes("教授")
    ) {
      return "advisor";
    }

    if (normalized.includes("master") || normalized.includes("ms") || roleText.includes("碩士")) {
      return "master";
    }

    if (
      normalized.includes("undergrad") ||
      normalized.includes("bachelor") ||
      roleText.includes("大學部") ||
      roleText.includes("學士")
    ) {
      return "undergraduate";
    }

    return "other";
  }

  // Keep in step with layouts/partials/haix/people-sections.html
  function buildPeopleCard(person, section) {
    const card = document.createElement("article");
    card.className = "people-card";
    card.dataset.username = person.username;
    card.dataset.peopleTags = person.tags.map((tag) => tag.key).join("|");
    card.dataset.search = [person.name, person.username, person.role, person.year, ...person.tags.map((tag) => tag.label), ...person.tags.map((tag) => topicLabels[tag.key] || ""), section.title, section.search]
      .join(" ")
      .toLowerCase();

    const photoLink = document.createElement("a");
    photoLink.className = "people-open-photo";
    photoLink.href = buildPeoplePath(person.username);
    photoLink.tabIndex = -1;
    photoLink.setAttribute("aria-hidden", "true");
    const photo = document.createElement("img");
    photo.alt = "";
    photo.width = 96;
    photo.height = 96;
    photo.loading = "lazy";
    photo.decoding = "async";
    setImage(photo, person.photo, FALLBACK_PEOPLE_PHOTO);
    photoLink.appendChild(photo);

    const body = document.createElement("div");
    body.className = "people-card__body";

    const name = document.createElement("h3");
    name.className = "people-name";
    markLanguage(name, person.name);
    const nameLink = document.createElement("a");
    nameLink.className = "people-open-name";
    nameLink.href = buildPeoplePath(person.username);
    nameLink.textContent = person.name;
    name.appendChild(nameLink);
    body.append(name, buildText("p", "people-meta", composePeopleMeta(person, true)));

    if (person.description) {
      body.appendChild(buildText("p", "people-desc", person.description));
    }
    if (person.tags.length) {
      const topics = document.createElement("p");
      topics.className = "people-topics";
      person.tags.forEach((tag, index) => {
        topics.append(index ? " · " : "", markLanguage(buildText("span", "", tag.label), tag.label));
      });
      body.appendChild(topics);
    }

    if (section.key === "advisor") {
      const links = buildPeopleLinks(person);
      if (links) {
        body.appendChild(links);
      }
    }

    card.append(photoLink, body);
    return card;
  }

  function buildText(tagName, className, text) {
    const node = document.createElement(tagName);
    if (className) {
      node.className = className;
    }
    node.textContent = text;
    return node;
  }

  function setImage(image, source, fallback) {
    image.onerror = () => {
      image.onerror = null;
      image.src = fallback;
    };
    image.src = source || fallback;
  }

  function setupPeopleFilter() {
    if (!peopleFilter || !peopleContainer) {
      return;
    }

    readPeopleFilterFromLocation();
    peopleFilter.hidden = false;
    peopleFilter.addEventListener("submit", (event) => event.preventDefault());
    peopleFilter.elements.q.addEventListener("input", () => {
      peopleFilterState.query = peopleFilter.elements.q.value;
      applyPeopleFilter({ updateUrl: true });
    });
    peopleFilter.addEventListener("reset", (event) => {
      event.preventDefault();
      clearPeopleFilter();
    });
    document.querySelector("[data-clear-people]").addEventListener("click", clearPeopleFilter);
    peopleFilter.elements.topic.addEventListener("change", (event) => setPeopleTopic(event.target.value));
    peopleFilter.querySelector(".people-filter-chips").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) {
        return;
      }
      if (button.classList.contains("people-topics-more")) {
        peopleFilterState.expanded = !peopleFilterState.expanded;
        layoutPeopleTopics();
        return;
      }
      setPeopleTopic(button.dataset.peopleTagKey === peopleFilterState.topic ? "" : button.dataset.peopleTagKey);
    });
    renderPeopleTopics(readBuiltPeople());
    applyPeopleFilter();
  }

  // Enough of each person to build the topic filter before (or without) any CSV.
  function readBuiltPeople() {
    return Array.from(peopleContainer.querySelectorAll(".people-card")).map((card) => {
      const topics = card.querySelector(".people-topics");
      return { tags: parsePeopleTags(topics ? topics.textContent.split(" · ").join(",") : "") };
    });
  }

  function readPeopleFilterFromLocation() {
    const params = new URLSearchParams(location.search);
    peopleFilterState.query = params.get("q") || "";
    peopleFilterState.topic = normalizePeopleTagKey(params.get("topic"));
    peopleFilter.elements.q.value = peopleFilterState.query;
  }

  function setPeopleTopic(key) {
    peopleFilterState.topic = normalizePeopleTagKey(key);
    applyPeopleFilter({ updateUrl: true });
  }

  function clearPeopleFilter() {
    peopleFilterState.query = "";
    peopleFilterState.topic = "";
    peopleFilter.elements.q.value = "";
    applyPeopleFilter({ updateUrl: true });
    peopleFilter.elements.q.focus({ preventScroll: true });
  }

  function renderPeopleTopics(people) {
    const chips = peopleFilter.querySelector(".people-filter-chips");
    const topics = collectPeopleTags(people);
    chips.hidden = !topics.length;

    const buttons = [{ key: "", label: "All topics" }, ...topics].map((topic) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "people-filter-chip";
      button.dataset.peopleTagKey = topic.key;
      appendTopicLabel(button, topic);
      if (topic.count) {
        const count = document.createElement("span");
        count.className = "people-filter-chip__count";
        count.textContent = topic.count;
        button.append(" ", count);
      }
      return button;
    });

    const more = document.createElement("button");
    more.type = "button";
    more.className = "people-topics-more link-button";
    chips.replaceChildren(...buttons, more);

    // Phones get the same topics as a single select instead of rows of chips.
    const select = peopleFilter.elements.topic;
    select.closest(".field").hidden = !topics.length;
    select.replaceChildren(
      new Option("All topics", ""),
      ...topics.map((topic) => new Option(
        `${[topic.label, topicLabels[topic.key]].filter(Boolean).join(" ")} (${topic.count})`,
        topic.key
      ))
    );
  }

  function layoutPeopleTopics() {
    const chips = Array.from(peopleFilter.querySelectorAll(".people-filter-chip"));
    const more = peopleFilter.querySelector(".people-topics-more");
    if (!more) {
      return;
    }

    peopleFilter.elements.topic.value = peopleFilterState.topic;
    const limit = 6;
    const collapsible = chips.length > limit + 1;
    chips.forEach((chip, index) => {
      const active = chip.dataset.peopleTagKey === peopleFilterState.topic;
      chip.setAttribute("aria-pressed", active ? "true" : "false");
      chip.hidden = collapsible && !peopleFilterState.expanded && index >= limit && !active;
    });
    more.hidden = !collapsible;
    more.setAttribute("aria-expanded", peopleFilterState.expanded ? "true" : "false");
    more.textContent = peopleFilterState.expanded ? "Fewer topics" : `${chips.length - limit} more topics`;
  }

  function collectPeopleTags(people) {
    const tagMap = new Map();

    people.forEach((people) => {
      people.tags.forEach((tag) => {
        const existing = tagMap.get(tag.key);
        if (!existing) {
          tagMap.set(tag.key, {
            key: tag.key,
            label: tag.label,
            count: 1
          });
          return;
        }

        existing.count += 1;
      });
    });

    return Array.from(tagMap.values()).sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }

      return a.label.localeCompare(b.label, "zh-Hant", { sensitivity: "base", numeric: true });
    });
  }

  function applyPeopleFilter(options = {}) {
    if (!peopleFilter || !peopleContainer) {
      return;
    }

    const words = searchWords(peopleFilterState.query);
    const topic = peopleFilterState.topic;
    const cards = Array.from(peopleContainer.querySelectorAll(".people-card"));
    let shown = 0;

    cards.forEach((card) => {
      const tags = String(card.dataset.peopleTags || "").split("|").map(normalizePeopleTagKey);
      const visible = (!topic || tags.includes(topic)) && matchesWords(card.dataset.search, words);
      card.hidden = !visible;
      shown += visible ? 1 : 0;
    });

    peopleContainer.querySelectorAll(".people-section").forEach((section) => {
      const visible = section.querySelectorAll(".people-card:not([hidden])").length;
      section.hidden = !visible;
      section.querySelector(".people-section-count").textContent = visible;
    });

    const filtering = Boolean(words.length || topic);
    peopleFilter.querySelector(".toolbar__status").textContent = filtering
      ? `${shown} of ${cards.length} people`
      : `${cards.length} people`;
    peopleFilter.querySelector("[type=reset]").hidden = !filtering || !shown;
    byId("people-empty").hidden = shown > 0;
    layoutPeopleTopics();
    layoutPeopleJump();

    if (options.updateUrl) {
      writeFilterToLocation({ q: peopleFilterState.query.trim(), topic });
    }
  }

  function layoutPeopleJump() {
    const jump = byId("people-jump");
    const sections = Array.from(peopleContainer.querySelectorAll(".people-section:not([hidden])"));
    jump.hidden = sections.length < 2;
    jump.replaceChildren(...sections.map((section) => {
      const heading = section.querySelector(".people-section-title");
      const link = document.createElement("a");
      link.href = `#${heading.id}`;
      const count = heading.querySelector(".people-section-count").textContent;
      link.append(buildText("span", "jump__label", heading.firstChild.textContent.trim()), " ", count);
      return link;
    }));
  }

  function searchWords(value) {
    return String(value || "").normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  }

  function matchesWords(haystack, words) {
    const text = String(haystack || "").normalize("NFKC").toLowerCase();
    return words.every((word) => text.includes(word));
  }

  function writeFilterToLocation(values) {
    const params = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => {
      if (value) {
        params.set(key, value);
      }
    });
    const query = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${query ? `?${query}` : ""}`);
  }

  function setupPublicationFilter() {
    const form = byId("publication-filter");
    if (!form) {
      return;
    }

    const search = form.elements.q;
    const year = form.elements.year;
    const params = new URLSearchParams(location.search);
    search.value = params.get("q") || "";
    let wantedYear = params.get("year") || "";

    const apply = (updateUrl) => {
      // A year may exist only in the live rows, so keep asking for it until they arrive.
      year.value = wantedYear;
      if (year.selectedIndex < 0) {
        year.value = "";
      }
      const groups = Array.from(publicationArchive.querySelectorAll("[data-publication-group]"));
      const cards = Array.from(publicationArchive.querySelectorAll(".publication-card"));
      const words = searchWords(search.value);
      let shown = 0;
      cards.forEach((card) => {
        const cardYear = card.dataset.year || "Undated";
        const visible = (!year.value || cardYear === year.value) && matchesWords(card.dataset.search, words);
        card.hidden = !visible;
        shown += visible ? 1 : 0;
      });
      groups.forEach((group) => {
        group.hidden = !group.querySelector(".publication-card:not([hidden])");
      });

      const filtering = Boolean(words.length || year.value);
      form.querySelector(".toolbar__status").textContent = filtering
        ? `${shown} of ${cards.length} publications`
        : `${cards.length} publications`;
      form.querySelector("[type=reset]").hidden = !filtering || !shown;
      byId("publication-empty").hidden = shown > 0;
      if (updateUrl) {
        writeFilterToLocation({ q: search.value.trim(), year: year.value });
      }
    };

    const clear = () => {
      search.value = "";
      wantedYear = "";
      apply(true);
      search.focus({ preventScroll: true });
    };

    form.hidden = false;
    form.addEventListener("submit", (event) => event.preventDefault());
    form.addEventListener("input", (event) => {
      if (event.target === year) {
        wantedYear = year.value;
      }
      apply(true);
    });
    form.addEventListener("reset", (event) => {
      event.preventDefault();
      clear();
    });
    document.querySelector("[data-clear-publications]").addEventListener("click", clear);
    applyPublicationFilter = () => apply(false);
    apply(false);
  }

  function setupPeopleModal() {
    if (!peopleModal) {
      return;
    }

    peopleContainer.addEventListener("click", (event) => {
      const link = event.target.closest(".people-open-photo, .people-open-name");
      const card = link ? link.closest("[data-username]") : null;
      const person = card ? peopleByUsername.get(card.dataset.username) : null;
      // Modified clicks and people we have no data for keep the plain link.
      if (!person || isModifiedClick(event)) {
        return;
      }

      event.preventDefault();
      openPeopleModal(person, { pushHistory: true });
    });

    peopleModal.addEventListener("click", (event) => {
      const topic = event.target.closest(".topic");
      if (topic && !isModifiedClick(event)) {
        event.preventDefault();
        hidePeopleModal();
        history.replaceState({}, "", PEOPLE_LIST_PATH);
        peopleFilterState.query = "";
        peopleFilter.elements.q.value = "";
        setPeopleTopic(topic.dataset.peopleTagKey);
        window.scrollTo(0, 0);
        return;
      }
      if (event.target.closest("[data-modal-close]")) {
        dismissPeopleModal();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !peopleModal.hidden) {
        event.preventDefault();
        dismissPeopleModal();
      }
    });

    window.addEventListener("popstate", () => {
      if (!extractPeopleFromLocation()) {
        readPeopleFilterFromLocation();
        applyPeopleFilter();
      }
      syncPeopleModalFromLocation(true);
    });
  }

  function syncPeopleModalFromLocation(isFinal) {
    if (!peopleModal) {
      return;
    }

    const requested = extractPeopleFromLocation();

    if (!requested) {
      hidePeopleModal();
      return;
    }
    if (peopleModal.dataset.people && !isFinal) {
      return;
    }

    const person = findPeopleByRouteToken(requested);
    if (!person) {
      // Wait for the live sheet before deciding that somebody does not exist.
      if (isFinal) {
        reportMissingPerson(requested);
      }
      return;
    }

    openPeopleModal(person, { pushHistory: false });

    if (location.search) {
      history.replaceState({}, "", buildPeoplePath(person.username));
    }
  }

  function reportMissingPerson(token) {
    hidePeopleModal();
    const notice = byId("people-notice");
    notice.textContent = `No profile found for “${token}”. Everyone currently listed is below.`;
    notice.hidden = false;
    history.replaceState({}, "", PEOPLE_LIST_PATH);
  }

  function findPeopleByRouteToken(token) {
    const normalized = slugifyUsername(token);
    if (!normalized) {
      return null;
    }

    return peopleByUsername.get(normalized) || peopleByAlias.get(normalized) || null;
  }

  function extractPeopleFromLocation() {
    const params = new URLSearchParams(location.search);
    const query = params.get("people");
    if (query) {
      return slugifyUsername(safeDecodeURIComponent(query));
    }

    const segments = location.pathname.split("/").filter(Boolean);
    if (!segments.length) {
      return "";
    }

    const peopleRootSegment = PEOPLE_LIST_PATH.replace(/^\/+|\/+$/g, "");
    if (!peopleRootSegment || segments[0] !== peopleRootSegment) {
      return "";
    }

    if (segments.length < 2) {
      return "";
    }

    return slugifyUsername(safeDecodeURIComponent(segments[1]));
  }

  function safeDecodeURIComponent(value) {
    try {
      return decodeURIComponent(String(value || ""));
    } catch (_error) {
      return String(value || "");
    }
  }

  function cleanPeopleListPath(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed) {
      return "";
    }

    const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withLeadingSlash.endsWith("/") ? withLeadingSlash : `${withLeadingSlash}/`;
  }

  function buildPeoplePath(username) {
    return `${PEOPLE_LIST_PATH}${encodeURIComponent(String(username || "").trim())}/`;
  }

  function openPeopleModal(person, options = {}) {
    const { pushHistory = false } = options;
    if (!peopleModal) {
      return;
    }

    const wasHidden = peopleModal.hidden;
    // Refilling an unchanged profile would drop keyboard focus inside it.
    const signature = profileSignature(person);
    if (wasHidden || signature !== openProfileSignature) {
      fillProfile("people-modal", person, 3);
      openProfileSignature = signature;
    }

    peopleModal.hidden = false;
    peopleModal.dataset.people = person.username;
    document.body.classList.add("modal-open");
    setPageInert(true);
    document.title = `${person.name} | HAIX Lab`;

    if (wasHidden) {
      peopleModal.querySelector(".people-modal__dialog").scrollTop = 0;
      peopleModalCloseButton.focus({ preventScroll: true });
    }

    if (pushHistory) {
      history.pushState({ openedFromList: true }, "", buildPeoplePath(person.username));
    }
  }

  function profileSignature(person) {
    return JSON.stringify([person, publicationsByUsername.get(person.username)]);
  }

  function isModifiedClick(event) {
    return Boolean(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  }

  // lang on Chinese text, so screen readers pronounce it as Chinese
  function markLanguage(node, text) {
    if (/\p{Script=Han}/u.test(text)) {
      node.lang = "zh-Hant";
    } else {
      node.removeAttribute("lang");
    }
    return node;
  }

  function setPageInert(inert) {
    Array.from(document.body.children).forEach((node) => {
      if (node !== peopleModal && node.tagName !== "SCRIPT") {
        node.inert = inert;
      }
    });
  }

  // Shared by the People dialog and the standalone profile page.
  function fillProfile(prefix, person, level) {
    const part = (name) => byId(`${prefix}-${name}`);

    const photo = part("photo");
    photo.alt = person.name;
    setImage(photo, person.photo, FALLBACK_PEOPLE_PHOTO);
    part("name").textContent = person.name;
    markLanguage(part("name"), person.name);
    part("meta").textContent = composePeopleMeta(person);

    const description = part("desc");
    description.textContent = person.description;
    description.hidden = !person.description;

    const links = buildPeopleLinks(person);
    part("links").replaceChildren(...(links ? [links] : []));

    const topics = part("tags");
    topics.replaceChildren();
    topics.hidden = !person.tags.length;
    if (person.tags.length) {
      const list = document.createElement("ul");
      person.tags.forEach((tag) => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.className = "topic";
        link.href = `${PEOPLE_LIST_PATH}?topic=${encodeURIComponent(tag.key)}`;
        link.dataset.peopleTagKey = tag.key;
        appendTopicLabel(link, tag);
        item.appendChild(link);
        list.appendChild(item);
      });
      topics.append(buildText(`h${level}`, "profile-label", "Topics"), list);
    }

    const markdown = String(person.profileMarkdown || "").trim();
    const content = part("content");
    content.replaceChildren(...(markdown ? [parseMarkdownToFragment(markdown)] : []));
    if (markdown && !markdown.startsWith("#")) {
      const label = peopleSectionKey(person) === "alumni" ? "Thesis" : "About";
      content.prepend(buildText(`h${level}`, "profile-label", label));
    }
    fillProfilePublications(part("publications"), person, level);
  }

  function fillProfilePublications(container, person, level) {
    const publications = publicationsByUsername.get(person.username) || [];
    container.replaceChildren();
    container.hidden = !publications.length;
    if (!publications.length) {
      return;
    }

    const heading = buildText(`h${level}`, "profile-label", "Publications ");
    heading.appendChild(buildText("span", "people-section-count", publications.length));
    const list = document.createElement("div");
    list.className = "publication-list publication-list--compact";
    list.append(...publications.map((publication) => buildPublicationCard(publication, level + 1)));
    container.append(heading, list);
  }

  function refreshProfilePage() {
    const person = peopleByUsername.get(profilePage.dataset.profile);
    if (person) {
      fillProfile("profile", person, 2);
    }
  }

  function hidePeopleModal() {
    if (!peopleModal || peopleModal.hidden) {
      return;
    }

    const card = findPeopleCard(peopleModal.dataset.people);
    peopleModal.hidden = true;
    delete peopleModal.dataset.people;
    document.body.classList.remove("modal-open");
    setPageInert(false);
    document.title = defaultDocumentTitle;

    if (card) {
      card.querySelector(".people-open-name").focus({ preventScroll: true });
    }
  }

  function dismissPeopleModal() {
    if (history.state && history.state.openedFromList) {
      history.back();
      return;
    }

    hidePeopleModal();
    history.pushState({}, "", PEOPLE_LIST_PATH);
  }

  function parseMarkdownToFragment(markdownText) {
    const fragment = document.createDocumentFragment();
    const lines = String(markdownText || "").replace(/\r\n?/g, "\n").split("\n");

    let paragraphLines = [];
    let listElement = null;

    const flushParagraph = () => {
      if (!paragraphLines.length) {
        return;
      }

      const paragraph = document.createElement("p");
      paragraphLines.forEach((line, index) => {
        appendInlineMarkdown(paragraph, line);
        if (index < paragraphLines.length - 1) {
          paragraph.appendChild(document.createElement("br"));
        }
      });
      fragment.appendChild(paragraph);
      paragraphLines = [];
    };

    const flushList = () => {
      if (!listElement) {
        return;
      }

      fragment.appendChild(listElement);
      listElement = null;
    };

    lines.forEach((line) => {
      const trimmed = line.trim();
      const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
      const listMatch = line.match(/^\s*[-*]\s+(.+)$/);

      if (!trimmed) {
        flushParagraph();
        flushList();
        return;
      }

      if (headingMatch) {
        flushParagraph();
        flushList();
        const level = headingMatch[1].length;
        const heading = document.createElement(`h${level}`);
        appendInlineMarkdown(heading, headingMatch[2].trim());
        fragment.appendChild(heading);
        return;
      }

      if (listMatch) {
        flushParagraph();
        if (!listElement) {
          listElement = document.createElement("ul");
        }

        const item = document.createElement("li");
        appendInlineMarkdown(item, listMatch[1]);
        listElement.appendChild(item);
        return;
      }

      flushList();
      paragraphLines.push(line);
    });

    flushParagraph();
    flushList();

    if (!fragment.childNodes.length) {
      const paragraph = document.createElement("p");
      paragraph.textContent = String(markdownText || "");
      fragment.appendChild(paragraph);
    }

    return fragment;
  }

  function appendInlineMarkdown(container, line) {
    const pattern = /(!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g;
    let cursor = 0;
    let match;

    while ((match = pattern.exec(line)) !== null) {
      if (match.index > cursor) {
        container.appendChild(document.createTextNode(line.slice(cursor, match.index)));
      }

      if (match[2] !== undefined && match[3] !== undefined) {
        const imageNode = buildMarkdownImage(match[3], match[2], match[0]);
        container.appendChild(imageNode);
      } else if (match[4] && match[5]) {
        const link = buildMarkdownLink(match[5], match[4]);
        container.appendChild(link);
      } else if (match[6]) {
        const strong = document.createElement("strong");
        strong.textContent = match[6];
        container.appendChild(strong);
      } else if (match[7]) {
        const em = document.createElement("em");
        em.textContent = match[7];
        container.appendChild(em);
      } else if (match[8]) {
        const code = document.createElement("code");
        code.textContent = match[8];
        container.appendChild(code);
      }

      cursor = pattern.lastIndex;
    }

    if (cursor < line.length) {
      container.appendChild(document.createTextNode(line.slice(cursor)));
    }
  }

  function buildMarkdownLink(url, text) {
    const safeUrl = toSafeMarkdownUrl(url);
    if (!safeUrl) {
      return document.createTextNode(text);
    }

    const link = document.createElement("a");
    link.href = safeUrl;
    link.textContent = text;

    if (safeUrl.startsWith("http://") || safeUrl.startsWith("https://")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }

    return link;
  }

  function buildMarkdownImage(url, altText, rawText) {
    const safeUrl = toSafeImageUrl(url);
    if (!safeUrl) {
      return document.createTextNode(rawText || "");
    }

    const image = document.createElement("img");
    image.src = safeUrl;
    image.alt = altText || "";
    image.loading = "lazy";
    image.className = "people-modal__markdown-image";
    return image;
  }

  function toSafeMarkdownUrl(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }

    if (cleaned.startsWith("mailto:")) {
      const safeMailto = toSafeMailto(cleaned.slice(7));
      return safeMailto;
    }

    return toSafeExternalUrl(cleaned);
  }

  function toSafeImageUrl(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }

    if (cleaned.startsWith("/")) {
      return cleaned;
    }

    if (cleaned.startsWith("./") || cleaned.startsWith("../")) {
      return cleaned;
    }

    return toSafeExternalUrl(cleaned);
  }

  // Keep in step with layouts/partials/haix/research-areas.html
  function renderResearch(researchItems) {
    const current = researchContainer.querySelector(".research-topic");
    const headingTag = current ? current.tagName.toLowerCase() : "h3";

    if (!researchItems.length) {
      researchContainer.replaceChildren(buildNote("Research areas will be listed here soon."));
      return;
    }

    const list = document.createElement("ul");
    list.className = "research-list";
    researchItems.forEach((item) => {
      const row = document.createElement("li");
      if (item.topic) {
        row.appendChild(buildText(headingTag, "research-topic", item.topic));
      }
      if (item.description) {
        const description = document.createElement("p");
        description.textContent = item.description;
        row.appendChild(description);
      }
      list.appendChild(row);
    });
    researchContainer.replaceChildren(list);
  }

  // The sheet stores the admission year; profiles spell that out, list rows stay short.
  function composePeopleMeta(person, short = false) {
    const year = person.year && !short ? `${person.year} cohort` : person.year;
    return [person.role, person.degree, year].filter(Boolean).join(" · ") || "Member";
  }

  function buildPeopleLinks(people) {
    const linkItems = [
      { label: "Email", url: toSafeMailto(people.email), external: false },
      { label: "GitHub", url: toSafeExternalUrl(people.github), external: true },
      { label: "ORCID", url: toSafeExternalUrl(people.orcid), external: true },
      { label: "Scholar", url: toSafeExternalUrl(people.scholar), external: true },
      { label: "Website", url: toSafeExternalUrl(people.website), external: true }
    ].filter((item) => item.url);

    if (!linkItems.length) {
      return null;
    }

    const container = document.createElement("div");
    container.className = "people-links";

    linkItems.forEach((item) => {
      const link = document.createElement("a");
      link.className = "people-link";
      link.href = item.url;
      if (item.external) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      link.textContent = item.label;
      container.appendChild(link);
    });

    return container;
  }

  function renderPublications(publications) {
    if (!publications.length) {
      publicationsContainer.replaceChildren(buildNote("No publications listed yet."));
      return;
    }

    const limit = Number(publicationsContainer.dataset.limit) || publications.length;
    publicationsContainer.replaceChildren(
      ...publications.slice(0, limit).map((publication) => buildPublicationCard(publication, 3))
    );
  }

  // The Research page list. Keep in step with layouts/research/list.html
  function renderPublicationArchive(publications) {
    const regular = publications.filter((publication) => publication.category !== "late-breaking");
    const lateBreaking = publications.filter((publication) => publication.category === "late-breaking");
    const lateSection = byId("late-breaking-work");

    const byYear = new Map();
    regular.forEach((publication) => {
      const label = publication.year || "Undated";
      byYear.set(label, [...(byYear.get(label) || []), publication]);
    });

    const restore = rememberReadingPosition([publicationArchive, lateSection]);
    publicationArchive.replaceChildren(...Array.from(byYear, ([label, items]) => {
      const group = document.createElement("section");
      group.className = "ledger ledger--year";
      group.dataset.publicationGroup = "";
      group.setAttribute("aria-label", label === "Undated" ? "Undated publications" : `Publications from ${label}`);
      const list = document.createElement("div");
      list.className = "ledger__body publication-list";
      list.append(...items.map((publication) => buildPublicationCard(publication, 4)));
      group.append(buildText("h3", "year-label", label), list);
      return group;
    }));
    byId("publications").hidden = !regular.length;
    const jump = byId("jump-publications");
    jump.hidden = !regular.length;
    jump.querySelector(".jump__label").textContent = `Go to ${regular.length} publications`;

    lateSection.hidden = !lateBreaking.length;
    lateSection.querySelector(".publication-list")
      .replaceChildren(...lateBreaking.map((publication) => buildPublicationCard(publication, 3)));
    const lateJump = byId("jump-late-breaking");
    if (lateBreaking.length) {
      const link = lateJump || document.createElement("a");
      link.id = "jump-late-breaking";
      link.href = "#late-breaking-work";
      link.replaceChildren(buildText("span", "jump__label", "Late-breaking work"), ` ${lateBreaking.length}`);
      jump.after(link);
    } else if (lateJump) {
      lateJump.remove();
    }

    byId("publication-filter").elements.year
      .replaceChildren(new Option("All years", ""), ...Array.from(byYear.keys(), (label) => new Option(label, label)));
    applyPublicationFilter();
    restore();
  }

  // Replacing a long list must not move what the reader is looking at or drop focus.
  function rememberReadingPosition(containers) {
    const cards = () => containers.flatMap((node) => Array.from(node.querySelectorAll(".publication-card[id]")));
    const find = (id) => cards().find((card) => card.id === id);
    const reading = window.scrollY > 0 ? cards().find((card) => card.getBoundingClientRect().bottom > 0) : null;
    const top = reading && reading.getBoundingClientRect().top < window.innerHeight ? reading.getBoundingClientRect().top : null;
    const focused = document.activeElement;
    const focusedCard = focused && containers.some((node) => node.contains(focused)) ? focused.closest(".publication-card[id]") : null;
    const focusedIndex = focusedCard ? Array.from(focusedCard.querySelectorAll("a")).indexOf(focused) : -1;

    return () => {
      const card = top === null ? null : find(reading.id);
      if (card && !card.hidden) {
        window.scrollBy({ top: card.getBoundingClientRect().top - top, behavior: "instant" });
      }
      const nextFocus = focusedCard ? find(focusedCard.id) : null;
      const link = nextFocus ? nextFocus.querySelectorAll("a")[focusedIndex] : null;
      if (link) {
        link.focus({ preventScroll: true });
      }
    };
  }

  // Keep in step with layouts/partials/haix/publication.html
  function buildPublicationCard(publication, level) {
    const card = document.createElement("article");
    card.className = "publication-card";
    if (publicationArchive && publication.key) {
      card.id = publication.key;
    }
    card.dataset.year = publication.year;
    card.dataset.search = [publication.title, publication.authors, publication.proceedings, publication.year, publication.award]
      .join(" ")
      .toLowerCase();

    const thumb = document.createElement("img");
    thumb.className = "publication-thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.decoding = "async";
    setImage(thumb, publication.thumbnail, FALLBACK_PAPER_THUMB);

    const meta = document.createElement("div");
    meta.className = "publication-meta";
    meta.append(
      buildText(`h${level}`, "publication-title", publication.title),
      buildPublicationAuthors(publication),
      buildText("p", "publication-venue", composeVenueText(publication))
    );
    if (publication.award) {
      meta.appendChild(buildText("p", "publication-note", publication.award));
    }
    const links = buildPublicationLinks(publication);
    if (links) {
      meta.appendChild(links);
    }

    card.append(thumb, meta);
    return card;
  }

  function cachePublicationParticipation(publications) {
    publicationsByUsername.clear();

    publications.forEach((publication) => {
      resolvePublicationAuthors(publication).forEach((author) => {
        if (!author.person || !author.person.username) {
          return;
        }

        const username = author.person.username;
        const items = publicationsByUsername.get(username) || [];
        if (!items.includes(publication)) {
          items.push(publication);
        }
        publicationsByUsername.set(username, items);
      });
    });
  }

  function refreshOpenPeopleModal() {
    const person = peopleModal && !peopleModal.hidden ? peopleByUsername.get(peopleModal.dataset.people) : null;
    if (person && profileSignature(person) !== openProfileSignature) {
      fillProfile("people-modal", person, 3);
      openProfileSignature = profileSignature(person);
    }
  }

  function buildPublicationAuthors(publication) {
    const authors = resolvePublicationAuthors(publication);
    const container = document.createElement("p");
    container.className = "publication-authors";

    if (!authors.length) {
      container.textContent = "Authors to be updated";
      return container;
    }

    authors.forEach((author, index) => {
      if (index) {
        container.append(", ");
      }
      if (!author.person) {
        container.append(author.name);
        return;
      }
      const link = document.createElement("a");
      link.href = buildPeoplePath(author.person.username);
      link.textContent = author.name;
      container.appendChild(link);
    });

    return container;
  }

  function resolvePublicationAuthors(publication) {
    const names = splitPublicationAuthors(publication.authors);
    const usernames = parsePublicationAuthorUsernames(publication.authorUsernames);

    return names.map((name, index) => {
      const username = usernames[index] || "";
      const person = findPublicationAuthorPerson(name, username);
      return {
        name,
        person
      };
    });
  }

  function splitPublicationAuthors(authors) {
    return String(authors || "")
      .split(",")
      .map((author) => author.trim())
      .filter(Boolean);
  }

  function parsePublicationAuthorUsernames(value) {
    return String(value || "")
      // Blanks keep their place, so an outside author never shifts the next link.
      .split(/[;,|/、，]/)
      .map((username) => slugifyUsername(username));
  }

  function findPublicationAuthorPerson(name, username) {
    if (username) {
      const explicit = findPeopleByRouteToken(username);
      if (explicit) {
        return explicit;
      }
    }

    const nameKey = normalizeNameKey(name);
    return peopleByName.get(nameKey) || peopleByAlias.get(slugifyUsername(name)) || null;
  }

  function renderNews(newsItems) {
    // An undated row is a standing notice such as recruitment: first on the
    // News page, and in "Join & visit" on the homepage.
    const standing = newsItems.filter((item) => !item.dateDisplay);
    const dated = newsItems.filter((item) => item.dateDisplay);

    if (standingNewsContainer) {
      standingNewsContainer.replaceChildren(...standing.map(buildStandingNotice));
    }

    const datedOnly = newsContainer.dataset.datedOnly !== undefined;
    const limit = Number(newsContainer.dataset.limit) || newsItems.length;
    const visible = (datedOnly ? dated : [...standing, ...dated]).slice(0, limit);
    newsContainer.replaceChildren(...(visible.length ? visible.map((item) => buildNewsItem(item, datedOnly ? 3 : 2)) : [buildNote("No news yet.")]));
  }

  // Keep in step with layouts/partials/haix/news-item.html
  function buildNewsItem(item, level) {
    const card = document.createElement("article");
    card.className = item.dateDisplay ? "news-item" : "news-item news-item--standing";

    const date = document.createElement("p");
    date.className = "news-date";
    if (item.dateDisplay) {
      const time = document.createElement("time");
      time.dateTime = item.dateDisplay;
      time.textContent = item.dateDisplay;
      date.appendChild(time);
    } else {
      date.textContent = "Ongoing";
    }

    const body = document.createElement("div");
    body.className = "news-body";
    if (item.title) {
      body.appendChild(buildText(`h${level}`, "news-title", item.title));
    }
    appendNewsDetails(body, item);
    card.append(date, body);
    return card;
  }

  // Keep in step with layouts/partials/haix/standing-notice.html
  function buildStandingNotice(item) {
    const notice = document.createElement("div");
    notice.className = "standing-notice";
    if (item.title) {
      const title = document.createElement("h3");
      title.textContent = item.title;
      notice.appendChild(title);
    }
    appendNewsDetails(notice, item);
    return notice;
  }

  function appendNewsDetails(container, item) {
    if (item.content) {
      const content = document.createElement("div");
      content.className = "news-content";
      appendLinkedText(content, item.content);
      container.appendChild(content);
    }
    if (item.linkUrl) {
      const row = document.createElement("p");
      const link = buildExternalLink(item.linkUrl, item.linkText || "Read more");
      link.className = "news-link";
      row.appendChild(link);
      container.appendChild(row);
    }
  }

  function appendLinkedText(container, inputText) {
    const text = String(inputText || "");
    const lines = text.split(/\r?\n/);

    lines.forEach((line, lineIndex) => {
      appendLinksForLine(container, line);

      if (lineIndex < lines.length - 1) {
        container.appendChild(document.createElement("br"));
      }
    });
  }

  function appendLinksForLine(container, line) {
    const pattern = /\[([^[\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)])|([^\s@<>()[\]&;"']+@[^\s@<>()[\]&;"']+\.[A-Za-z]{2,})/g;
    let cursor = 0;
    let match;

    while ((match = pattern.exec(line)) !== null) {
      const matchText = match[0];
      const start = match.index;

      if (start > cursor) {
        container.appendChild(document.createTextNode(line.slice(cursor, start)));
      }

      if (match[1] && match[2]) {
        container.appendChild(buildExternalLink(match[2], match[1]));
      } else if (match[4]) {
        const mail = document.createElement("a");
        mail.href = `mailto:${match[4]}`;
        mail.textContent = match[4];
        container.appendChild(mail);
      } else {
        container.appendChild(buildExternalLink(match[3], match[3]));
      }

      cursor = start + matchText.length;
    }

    if (cursor < line.length) {
      container.appendChild(document.createTextNode(line.slice(cursor)));
    }
  }

  function buildExternalLink(url, text) {
    const safeUrl = toSafeExternalUrl(url);
    if (!safeUrl) {
      return document.createTextNode(text);
    }

    const link = document.createElement("a");
    link.href = safeUrl;
    // Links back into this site, e.g. a member's profile, stay in the same tab.
    if (new URL(safeUrl).host !== location.host && new URL(safeUrl).host !== "nycu-haix.github.io") {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    link.textContent = text;
    return link;
  }

  function toSafeExternalUrl(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }

    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch (_error) {
      return "";
    }

    return "";
  }

  // http(s), or a file on this site such as /files/paper.pdf
  function toSafeResourceUrl(value) {
    const cleaned = cleanUrl(value);
    return /^\/(?!\/)/.test(cleaned) ? cleaned : toSafeExternalUrl(cleaned);
  }

  function toSafeMailto(value) {
    const cleaned = cleanUrl(value);
    if (!cleaned) {
      return "";
    }

    // No ? or &, which would add mail headers such as bcc.
    if (!/^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(cleaned)) {
      return "";
    }

    return `mailto:${cleaned}`;
  }

  function composeVenueText(publication) {
    const pieces = [];
    const proceedings = publication.proceedings;

    if (proceedings) {
      pieces.push(proceedings);
    }

    if (publication.year) {
      pieces.push(publication.year);
    }

    return pieces.join(" · ") || "Venue to be updated";
  }

  function buildPublicationLinks(publication) {
    const container = document.createElement("p");
    container.className = "publication-links";

    const linkItems = [
      { label: "DOI", url: toSafeResourceUrl(publication.doi) },
      { label: "PDF", url: toSafeResourceUrl(publication.pdf) },
      { label: "Video", url: toSafeResourceUrl(publication.video) },
      { label: "Website", url: toSafeResourceUrl(publication.website) }
    ].filter((item) => item.url);

    if (!linkItems.length) {
      return null;
    }

    linkItems.forEach((item) => {
      const link = document.createElement("a");
      link.textContent = item.label;
      link.setAttribute("aria-label", `${item.label}: ${publication.title}`);
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      container.appendChild(link);
    });

    return container;
  }

  function buildNote(text) {
    const note = document.createElement("p");
    note.className = "empty-note";
    note.textContent = text;
    return note;
  }

  // Quiet note plus a retry, only when the live sheet could not be reached.
  function renderFeedNotice(allLive) {
    const existing = byId("feed-notice");
    if (allLive) {
      if (existing) {
        existing.remove();
      }
      return;
    }
    if (existing) {
      existing.querySelector("button").disabled = false;
      existing.querySelector("span").textContent = "Live updates are still unavailable. You are reading the last saved copy.";
      return;
    }

    const notice = document.createElement("p");
    notice.id = "feed-notice";
    notice.className = "notice";
    notice.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = "Live updates are unavailable. You are reading the last saved copy.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "link-button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      retry.disabled = true;
      text.textContent = "Checking for updates…";
      loadFeeds();
    });
    notice.append(text, " ", retry);

    const pageHead = document.querySelector(".page-head");
    if (pageHead) {
      pageHead.insertAdjacentElement("afterend", notice);
    } else {
      byId("main-content").appendChild(notice);
    }
  }

  function explainMissingPage(people) {
    const segments = location.pathname.split("/").filter(Boolean);
    const token = slugifyUsername(safeDecodeURIComponent(segments[segments.length - 1] || ""));
    if (!token) {
      return;
    }

    // Someone added to the sheet since the last build has no page of their own yet.
    const person = peopleByUsername.get(token);
    if (person) {
      location.replace(`${PEOPLE_LIST_PATH}?people=${encodeURIComponent(person.username)}`);
      return;
    }

    if (segments[0] === "people") {
      byId("not-found-detail").textContent = `No one is listed under “${token}”. They may have moved, or the link may have a typo.`;
    }

    const close = people
      .filter((item) => [item.username, slugifyUsername(item.name)].some((name) => name && isCloseName(token, name)))
      .slice(0, 4);
    const matches = byId("not-found-matches");
    matches.hidden = !close.length;
    if (close.length) {
      const list = document.createElement("ul");
      close.forEach((item) => {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = buildPeoplePath(item.username);
        link.textContent = item.name;
        row.append(link, ` ${composePeopleMeta(item)}`);
        list.appendChild(row);
      });
      matches.replaceChildren(buildText("h2", "profile-label", "Did you mean"), list);
    }
  }

  function isCloseName(token, name) {
    if (token.length >= 3 && (name.startsWith(token) || token.startsWith(name))) {
      return true;
    }
    return token.length >= 4 && editDistance(token, name) <= (token.length > 6 ? 2 : 1);
  }

  function editDistance(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_unused, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
      const row = [i];
      for (let j = 1; j <= b.length; j += 1) {
        row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      previous = row;
    }
    return previous[b.length];
  }
})();
