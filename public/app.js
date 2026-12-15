/* ===== API CLIENT ===== */
async function api(path, options = {}) {
  const { method = "GET", body, auth = false, signal, headers = {} } = options;
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(auth ? { "Authorization": token } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const message = (data && data.error) || (text && !text.startsWith("<") ? text.slice(0, 160) : "") || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function setButtonBusy(btn, busy, busyText) {
  if (!btn) return () => {};
  const original = btn.textContent;
  btn.disabled = !!busy;
  if (busy) {
    btn.dataset.originalText = original;
    btn.textContent = busyText || "Please wait…";
  } else {
    btn.textContent = btn.dataset.originalText || original;
    delete btn.dataset.originalText;
  }
  return () => setButtonBusy(btn, false);
}

function normalizeTitle(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function normalizeIsbn(s) { return String(s || "").replace(/[^0-9xX]/g, "").toLowerCase(); }
function bookKey(title, author) { return normalizeTitle(title) + "::" + normalizeTitle(author); }
function isBookInLibrary(candidate) {
  const cIsbn = normalizeIsbn(candidate.isbn);
  if (cIsbn) {
    const found = books.some(b => normalizeIsbn(b.isbn) && normalizeIsbn(b.isbn) === cIsbn);
    if (found) return true;
  }
  const k = bookKey(candidate.title, candidate.author);
  if (!k || k === "::") return false;
  return books.some(b => bookKey(b.title, b.author) === k);
}

function safeCoverUrl(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s, location.origin);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") return "";
    return u.toString();
  } catch { return ""; }
}

/* ===== STATE — unchanged ===== */
let token = localStorage.getItem("bookdex_token") || "";
let userName = localStorage.getItem("bookdex_name") || "";
let books = [];
let currentView = "all";
let searchQuery = "";
let sortBy = "added";
let saveInFlight = false;
let bulkMode = false;
let selectedBookIds = new Set();
let discoverSource = "all"; // all/google/openlibrary

const STATUS_CONFIG = {
  "Reading":      { cls:"badge-reading"   },
  "Completed":    { cls:"badge-completed" },
  "Plan to Read": { cls:"badge-plan"      },
  "On Hold":      { cls:"badge-hold"      },
  "Dropped":      { cls:"badge-dropped"   },
};
const COVER_COLORS = [
  ["#5F7F6A","#2F6B4F"],["#6B7F96","#4F7FA8"],["#7A6A60","#A68A7B"],
  ["#8A7A63","#C2A06A"],["#7A6A86","#9A8AA8"],["#6E7C74","#8FA39A"],
];

/* ===== BOOT ===== */
window.addEventListener("DOMContentLoaded", () => {
  if (token) { showApp(); loadBooks(); }
  else { document.getElementById("authBox").style.display = "flex"; }
});

function showApp() {
  document.getElementById("authBox").style.display = "none";
  document.getElementById("app").style.display = "flex";
  const initial = userName ? userName[0].toUpperCase() : "?";
  document.getElementById("user-avatar").textContent = initial;
  document.getElementById("user-name").textContent = userName || "—";
}

/* ===== AUTH ===== */
function showSignup() {
  document.getElementById("authMode-login").style.display = "none";
  document.getElementById("authMode-signup").style.display = "";
}
function showLogin() {
  document.getElementById("authMode-signup").style.display = "none";
  document.getElementById("authMode-login").style.display = "";
}
function showAuthMsg(id, msg, type) {
  const el = document.getElementById(id);
  el.textContent = msg; el.className = "auth-msg " + type; el.style.display = "block";
}

async function signup() {
  const btn = document.getElementById("signup-btn");
  const name=document.getElementById("signup-name").value.trim();
  const email=document.getElementById("signup-email").value.trim();
  const password=document.getElementById("signup-password").value;
  if(!name||!email||!password){showAuthMsg("signupMsg","All fields are required.","error");return;}
  if(password.length < 8){showAuthMsg("signupMsg","Password must be at least 8 characters.","error");return;}
  setButtonBusy(btn, true, "Creating account…");
  try {
    const data = await api("/api/signup", { method:"POST", body:{ name, email, password } });
    showAuthMsg("signupMsg", data.message || "Account created. Please log in.", "success");
    setTimeout(showLogin, 1200);
  } catch (err) {
    showAuthMsg("signupMsg", err.message || "Could not create account", "error");
  } finally {
    setButtonBusy(btn, false);
  }
}

async function login() {
  const btn = document.getElementById("login-btn");
  const email=document.getElementById("login-email").value.trim();
  const password=document.getElementById("login-password").value;
  if(!email||!password){showAuthMsg("loginMsg","Enter email and password.","error");return;}
  setButtonBusy(btn, true, "Signing in…");
  try {
    const data = await api("/api/login", { method:"POST", body:{ email, password } });
    token=data.token; userName=data.name||"User";
    localStorage.setItem("bookdex_token",token);
    localStorage.setItem("bookdex_name",userName);
    showApp(); await loadBooks();
  } catch (err) {
    showAuthMsg("loginMsg", err.message || "Login failed", "error");
  } finally {
    setButtonBusy(btn, false);
  }
}

function logout() {
  token=""; userName=""; books=[];
  localStorage.removeItem("bookdex_token"); localStorage.removeItem("bookdex_name");
  document.getElementById("app").style.display="none";
  document.getElementById("authBox").style.display="flex";
  document.getElementById("authMode-signup").style.display="none";
  document.getElementById("authMode-login").style.display="";
  document.getElementById("loginMsg").style.display="none";
  document.getElementById("login-email").value="";
  document.getElementById("login-password").value="";
}

async function loadBooks() {
  try {
    const data = await api("/api/books", { auth: true });
    books = Array.isArray(data) ? data : [];
    render();
  } catch (err) {
    if (err.status === 401) { logout(); return; }
    showToast(err.message || "Could not load books", "error");
    const page = document.getElementById("page-content");
    if (page && !books.length) page.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><div class="empty-title">Couldn't load your library</div><p class="empty-sub">${esc(err.message || "Please try again.")}</p><button class="btn btn-primary" style="margin-top:18px" onclick="loadBooks()">Retry</button></div>`;
  }
}

/* ===== NAVIGATION ===== */
function setView(view) {
  if (currentView === "discover" && view !== "discover") cleanupDiscover();
  currentView=view;
  const page=document.getElementById("page-content");
  page.classList.remove("page-enter"); void page.offsetWidth; page.classList.add("page-enter");
  render(); updateNavActive();
}

function updateNavActive() {
  document.querySelectorAll(".sidebar .nav-item").forEach((el)=>{
    const v = el.dataset.view || el.getAttribute("onclick")?.match(/setView\('([^']+)'\)/)?.[1];
    el.classList.toggle("active", v === currentView);
  });
  document.querySelectorAll(".mobile-nav-item[data-view]").forEach((el)=>{
    el.classList.toggle("active", el.dataset.view === currentView);
  });
}

function updateCounts() {
  document.getElementById("cnt-all").textContent=books.length;
  document.getElementById("cnt-reading").textContent=books.filter(b=>b.status==="Reading").length;
  document.getElementById("cnt-completed").textContent=books.filter(b=>b.status==="Completed").length;
  document.getElementById("cnt-plan").textContent=books.filter(b=>b.status==="Plan to Read").length;
  document.getElementById("cnt-hold").textContent=books.filter(b=>b.status==="On Hold").length;
  document.getElementById("cnt-dropped").textContent=books.filter(b=>b.status==="Dropped").length;
}

/* ===== HELPERS ===== */
function animateNumber(el, target, duration, opts={}){
  if(!el) return;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const decimals = opts.decimals || 0;
  const format = (n) => decimals > 0 ? Number(n).toFixed(decimals) : Math.round(n).toLocaleString();
  if (reduce || !isFinite(target)) { el.textContent = format(target); return; }
  const start = performance.now();
  function tick(now){
    const t = Math.min(1, (now - start) / duration);
    const ease = 1 - Math.pow(1 - t, 3);
    const val = target * ease;
    el.textContent = format(val);
    if (t < 1) requestAnimationFrame(tick);
    else el.textContent = format(target);
  }
  requestAnimationFrame(tick);
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[character]));
}
function getProgress(book){
  if(!book.pages||book.pages===0)return 0;
  return Math.min(100,Math.round((book.currentPage/book.pages)*100));
}
function getProgressColor(pct){
  if(pct>=100)return"#10B981";
  if(pct>=60)return"#0EA5E9";
  if(pct>=30)return"#2F6B4F";
  return"#9a96a0";
}
function makeCoverPlaceholder(book){
  const[bg1,bg2]=COVER_COLORS[(book.id||0)%COVER_COLORS.length];
  return`<div class="book-cover-placeholder" style="background:linear-gradient(160deg,${bg1},${bg2})">
    <div class="placeholder-title">${esc(book.title)}</div>
    <div class="placeholder-author">${esc(book.author)}</div>
  </div>`;
}

/* ===== RENDER ===== */
function getFilteredBooks(){
  let f=[...books];
  if(currentView!=="all"&&currentView!=="stats")f=f.filter(b=>b.status===currentView);
  if(searchQuery){const q=searchQuery.toLowerCase();f=f.filter(b=>b.title.toLowerCase().includes(q)||b.author.toLowerCase().includes(q)||(b.genre&&b.genre.toLowerCase().includes(q)));}
  switch(sortBy){
    case"added":f.sort((a,b)=>b.id-a.id);break;
    case"rating":f.sort((a,b)=>(b.rating||0)-(a.rating||0));break;
    case"rating-asc":f.sort((a,b)=>(a.rating||0)-(b.rating||0));break;
    case"pages":f.sort((a,b)=>(b.pages||0)-(a.pages||0));break;
    case"title":f.sort((a,b)=>a.title.localeCompare(b.title));break;
  }
  return f;
}

function renderBookCard(book,idx){
  const pct=getProgress(book),cfg=STATUS_CONFIG[book.status]||STATUS_CONFIG["Plan to Read"];
  const pColor=getProgressColor(pct);
  const cover=book.coverUrl?`<img src="${esc(safeCoverUrl(book.coverUrl))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div style="display:none;height:100%">${makeCoverPlaceholder(book)}</div>`:makeCoverPlaceholder(book);
  const delay=Math.min(idx*35,350);
  const checked = selectedBookIds.has(book.id);
  const selectable = bulkMode ? " selectable" : "";
  const selected = checked ? " selected" : "";
  const click = bulkMode ? `toggleBookSelection(${Number(book.id)})` : `openDetail(${Number(book.id)})`;
  return`<div class="book-card${selectable}${selected}" style="animation-delay:${delay}ms" onclick="${click}">
    <div class="book-cover">
      ${bulkMode?`<label class="select-check" onclick="event.stopPropagation()"><input type="checkbox" ${checked?"checked":""} onchange="toggleBookSelection(${Number(book.id)})" aria-label="Select ${esc(book.title)}"></label>`:""}
      ${cover}<span class="status-badge ${cfg.cls}">${esc(book.status)}</span>
    </div>
    <div class="book-info">
      <div class="book-title">${esc(book.title)}</div>
      <div class="book-author">${esc(book.author)}</div>
      ${book.status!=="Plan to Read"?`<div class="book-progress">
        <div class="progress-bar-wrap"><div class="progress-bar-fill" id="pb-${Number(book.id)}" style="width:0%;background:${pColor}"></div></div>
        <div class="progress-text"><span>${pct}%</span><span>${Number(book.currentPage)||0}/${Number(book.pages)||"?"} pp</span></div>
      </div>`:`<div class="book-progress-spacer"></div>`}
      <div class="book-meta">
        ${book.genre ? `<span class="book-genre" title="${esc(book.genre)}">${esc(book.genre)}</span>` : `<span class="book-genre book-genre-empty">Uncategorized</span>`}
        ${book.rating ? `<span class="book-rating">★ ${Number(book.rating)}</span>` : ``}
      </div>
    </div>
  </div>`;
}

function animateBars(){
  books.forEach(book=>{
    const el=document.getElementById(`pb-${book.id}`);
    if(!el)return;
    setTimeout(()=>{el.style.width=getProgress(book)+"%";},80);
  });
}

function render(){
  updateCounts();
  const page=document.getElementById("page-content");
  if(currentView==="stats"){renderStats(page);return;}
  if(currentView==="discover"){renderDiscover(page);return;}
  const filtered=getFilteredBooks();
  const title=currentView==="all"?"My Library":currentView;
  const totalPages=books.filter(b=>b.status==="Completed").reduce((s,b)=>s+(b.pages||0),0);

  page.innerHTML=`
    <div class="page-header">
      <h1 class="page-title">${esc(title)}</h1>
      <p class="page-subtitle" id="library-subtitle">${filtered.length} book${filtered.length!==1?"s":""} ${currentView==="all"?"in your collection":""}</p>
    </div>
    ${currentView==="all"?renderDashStats(totalPages):""}
    <div class="controls">
      <div class="search-box">
        <svg class="search-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <input id="library-search" type="text" placeholder="Search by title, author, or genre…" value="${esc(searchQuery)}" oninput="onLibrarySearchInput(this.value)">
      </div>
      <button class="share-btn" onclick="openShare()">🔗 Share</button>
      <select class="sort-select" onchange="sortBy=this.value;renderLibraryGrid()">
        <option value="added" ${sortBy==="added"?"selected":""}>Recently Added</option>
        <option value="rating" ${sortBy==="rating"?"selected":""}>Highest Rating</option>
        <option value="rating-asc" ${sortBy==="rating-asc"?"selected":""}>Lowest Rating</option>
        <option value="pages" ${sortBy==="pages"?"selected":""}>Most Pages</option>
        <option value="title" ${sortBy==="title"?"selected":""}>A – Z</option>
      </select>
      <button class="btn btn-secondary" onclick="toggleBulkMode()">${bulkMode?"Done":"Select"}</button>
      <button class="add-btn" onclick="openAddForm()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
        Add Book
      </button>
    </div>
    <div id="bulk-bar" class="bulk-bar" style="display:${bulkMode?"flex":"none"}"></div>
    <div id="library-grid-wrap"></div>
  `;
  updateNavActive();
  renderLibraryGrid();
}

function onLibrarySearchInput(value) {
  searchQuery = value;
  // update subtitle + grid only (keep focus in input)
  const subtitle = document.getElementById("library-subtitle");
  const filtered = getFilteredBooks();
  if (subtitle) subtitle.textContent = `${filtered.length} book${filtered.length!==1?"s":""} ${currentView==="all"?"in your collection":""}`;
  renderLibraryGrid();
}

function renderLibraryGrid() {
  const wrap = document.getElementById("library-grid-wrap");
  if (!wrap) return;
  const filtered = getFilteredBooks();
  const subtitle = document.getElementById("library-subtitle");
  if (subtitle) subtitle.textContent = `${filtered.length} book${filtered.length!==1?"s":""} ${currentView==="all"?"in your collection":""}`;
  if (filtered.length === 0) {
    wrap.innerHTML = `<div class="empty-state"><div class="empty-icon">📚</div><div class="empty-title">No books here yet</div><p class="empty-sub">${searchQuery?"Try a different search term":"Add your first book to get started!"}</p></div>`;
  } else {
    wrap.innerHTML = `<div class="book-grid">${filtered.map(renderBookCard).join("")}</div>`;
  }
  renderBulkBar(filtered);
  setTimeout(animateBars,30);
}

function renderDashStats(totalPages){
  const by=s=>books.filter(b=>b.status===s).length;
  const rated=books.filter(b=>b.rating);
  const avg=rated.length?Math.round(rated.reduce((s,b)=>s+b.rating,0)/rated.length*10)/10:"—";
  const delay=i=>`animation-delay:${i*60}ms`;
  return`<div class="stats-grid">
    <div class="stat-card amber" style="${delay(0)}"><div class="stat-label">Total Books</div><div class="stat-value">${books.length}</div><div class="stat-sub">in library</div></div>
    <div class="stat-card blue" style="${delay(1)}"><div class="stat-label">Reading</div><div class="stat-value">${by("Reading")}</div><div class="stat-sub">in progress</div></div>
    <div class="stat-card teal" style="${delay(2)}"><div class="stat-label">Completed</div><div class="stat-value">${by("Completed")}</div><div class="stat-sub">finished</div></div>
    <div class="stat-card purple" style="${delay(3)}"><div class="stat-label">Plan to Read</div><div class="stat-value">${by("Plan to Read")}</div><div class="stat-sub">queued</div></div>
    <div class="stat-card" style="${delay(4)}"><div class="stat-label">Pages Read</div><div class="stat-value" style="color:#2F6B4F">${totalPages.toLocaleString()}</div><div class="stat-sub">total pages</div></div>
    <div class="stat-card" style="${delay(5)}"><div class="stat-label">Avg Rating</div><div class="stat-value" style="color:#F59E0B">${avg}</div><div class="stat-sub">out of 10</div></div>
  </div>`;
}

function renderStats(page){
  const by=s=>books.filter(b=>b.status===s).length;
  const totalBooks = books.length;
  const completedCount = by("Completed");
  const totalPages=books.filter(b=>b.status==="Completed").reduce((s,b)=>s+(b.pages||0),0);
  const rated=books.filter(b=>b.rating);
  const avg=rated.length?Math.round(rated.reduce((s,b)=>s+b.rating,0)/rated.length*10)/10:null;
  const genres={};
  books.forEach(b=>{if(b.genre)genres[b.genre]=(genres[b.genre]||0)+1;});
  const topGenres=Object.entries(genres).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const maxG=topGenres.length?topGenres[0][1]:1;
  const sList=["Reading","Completed","Plan to Read","On Hold","Dropped"];
  const sColor=["#0EA5E9","#10B981","#2F6B4F","#F59E0B","#DB2777"];
  const ratingMax = Math.max(1, ...Array.from({length:10},(_,i)=>books.filter(b=>b.rating===i+1).length));

  page.innerHTML=`
    <div class="page-header">
      <h1 class="page-title">Statistics 📊</h1>
      <p class="page-subtitle">Your reading insights at a glance</p>
    </div>
    <div class="stats-grid">
      <div class="stat-card amber"><div class="stat-label">Total Books</div><div class="stat-value" id="stat-total">0</div></div>
      <div class="stat-card teal"><div class="stat-label">Completed</div><div class="stat-value" id="stat-completed">0</div></div>
      <div class="stat-card"><div class="stat-label">Pages Read</div><div class="stat-value" id="stat-pages" style="color:#2F6B4F">0</div></div>
      <div class="stat-card"><div class="stat-label">Avg Rating</div><div class="stat-value" id="stat-avg" style="color:#F59E0B">—</div></div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-bottom:28px">
      <div style="background:rgba(255,255,255,0.8);backdrop-filter:blur(12px);border:1.5px solid rgba(255,255,255,0.85);border-radius:var(--r3);padding:24px;box-shadow:var(--shadow-card)">
        <div class="modal-section-title">Status Breakdown</div>
        <div class="donut-wrap">
          <div class="donut-chart">
            <svg viewBox="0 0 42 42" aria-hidden="true">
              <circle cx="21" cy="21" r="15.9155" fill="none" stroke="rgba(47,107,79,0.08)" stroke-width="5.5"/>
              ${(() => {
                const r = 15.9155;
                const c = 2 * Math.PI * r;
                let offset = 0;
                return sList.map((s,i)=>{
                  const cnt = by(s);
                  const pct = totalBooks ? (cnt / totalBooks) * 100 : 0;
                  const seg = (pct / 100) * c;
                  const dash = `${seg} ${c - seg}`;
                  const off = -offset;
                  offset += seg;
                  return `<circle class="donut-seg" id="ds-${i}" data-dash="${dash}" data-offset="${off}" cx="21" cy="21" r="${r}" stroke="${sColor[i]}" stroke-width="5.5" stroke-dasharray="0 ${c}" stroke-dashoffset="${off}"/>`;
                }).join("");
              })()}
            </svg>
            <div class="donut-center">
              <div class="donut-center-num" id="stat-donut-total">0</div>
              <div class="donut-center-label">Books</div>
            </div>
          </div>
          <div class="donut-legend">
            ${sList.map((s,i)=>{
              const cnt=by(s),pct=books.length?Math.round(cnt/books.length*100):0;
              return`<div class="donut-legend-row">
                <span class="donut-dot" style="background:${sColor[i]}"></span>
                <span class="donut-legend-name">${esc(s)}</span>
                <span class="donut-legend-val">${cnt} (${pct}%)</span>
              </div>`;
            }).join("")}
          </div>
        </div>
      </div>
      <div style="background:rgba(255,255,255,0.8);backdrop-filter:blur(12px);border:1.5px solid rgba(255,255,255,0.85);border-radius:var(--r3);padding:24px;box-shadow:var(--shadow-card)">
        <div class="modal-section-title">Genres</div>
        ${topGenres.length?topGenres.map(([g,cnt],i)=>{
          return`<div style="margin-bottom:16px">
            <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px;font-weight:600">
              <span style="color:var(--text)">${esc(g)}</span><span style="color:var(--text3)">${cnt}</span>
            </div>
            <div class="progress-bar-wrap" style="height:10px"><div class="progress-bar-fill stat-anim" id="gb-${i}" style="width:0%;background:linear-gradient(90deg,#6F9B82,#2F6B4F)"></div></div>
          </div>`;
        }).join(""):"<p style=\"color:var(--text3);font-size:14px;font-weight:500\">No genre data yet</p>"}
      </div>
    </div>
    <div style="background:rgba(255,255,255,0.8);backdrop-filter:blur(12px);border:1.5px solid rgba(255,255,255,0.85);border-radius:var(--r3);padding:24px;margin-bottom:24px;box-shadow:var(--shadow-card)">
      <div class="modal-section-title">Rating Distribution</div>
      <div class="rating-bars">
        ${Array.from({length:10},(_,i)=>{
          const score=i+1;
          const cnt=books.filter(b=>b.rating===score).length;
          const h = cnt ? Math.max(10, Math.round((cnt / ratingMax) * 100)) : 4;
          const bg = cnt ? "linear-gradient(180deg,#8FB39D 0%,#2F6B4F 100%)" : "rgba(47,107,79,0.08)";
          const shadow = cnt ? "box-shadow:0 6px 14px rgba(47,107,79,0.18)" : "";
          return`<div class="rating-bar-col">
            <div class="rating-count" id="rc-${score}">${cnt?cnt:""}</div>
            <div class="rating-bar-track">
              <div class="rating-bar ${cnt?"":"empty"}" id="rb-${score}" data-height="${h}" style="height:0%;background:${bg};${shadow}"></div>
            </div>
            <span style="font-size:11px;color:var(--text3);font-weight:700">${score}</span>
          </div>`;
        }).join("")}
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end">
      <button class="add-btn" onclick="openAddForm()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>Add Book
      </button>
    </div>
  `;
  updateNavActive();

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const d = reduce ? 0 : 1200;

  // Count-up numbers
  animateNumber(document.getElementById("stat-total"), totalBooks, d);
  animateNumber(document.getElementById("stat-completed"), completedCount, d);
  animateNumber(document.getElementById("stat-pages"), totalPages, d + 200);
  const avgEl = document.getElementById("stat-avg");
  if (avg === null) { if(avgEl) avgEl.textContent = "—"; }
  else { animateNumber(avgEl, avg, d, {decimals:1}); }

  // Bars / donut animate in with gentle stagger
  setTimeout(()=>{
    // Donut segments
    animateNumber(document.getElementById("stat-donut-total"), totalBooks, reduce ? 0 : 1600);
    sList.forEach((s,i)=>{
      const el=document.getElementById(`ds-${i}`);
      if(!el) return;
      const dash = el.getAttribute('data-dash');
      const off = el.getAttribute('data-offset');
      const apply = ()=>{ el.style.strokeDasharray = dash; el.style.strokeDashoffset = off; };
      if (reduce) { apply(); }
      else { setTimeout(apply, 180 + i * 160); }
    });

    topGenres.forEach(([g,cnt],i)=>{
      const pct=Math.round(cnt/maxG*100);
      const el=document.getElementById(`gb-${i}`);
      if(el) setTimeout(()=>{ el.style.width=pct+"%"; }, 200 + i * 140);
    });
    Array.from({length:10},(_,i)=>{
      const score=i+1;
      const cnt=books.filter(b=>b.rating===score).length;
      const bar=document.getElementById(`rb-${score}`);
      const label=document.getElementById(`rc-${score}`);
      if(bar){
        setTimeout(()=>{
          bar.style.height = (bar.dataset.height || 0) + "%";
          if(label && cnt){ label.classList.add('show'); }
        }, 260 + i * 70);
      }
    });
  }, 180);
}

/* ===== BOOK DETAIL ===== */
function openDetail(id){
  const book=books.find(b=>b.id===id);if(!book)return;
  const pct=getProgress(book),cfg=STATUS_CONFIG[book.status]||STATUS_CONFIG["Plan to Read"];
  const pColor=getProgressColor(pct);
  const stars=Array.from({length:10},(_,i)=>`<span class="star ${book.rating&&i<book.rating?"filled":"empty"}">★</span>`).join("");
  const overlay=document.createElement("div");
  overlay.className="modal-overlay";
  overlay.innerHTML=`<div class="modal">
    <div class="modal-hero">
      <div class="modal-cover">
        ${safeCoverUrl(book.coverUrl)?`<img src="${esc(safeCoverUrl(book.coverUrl))}" alt="" referrerpolicy="no-referrer">`:`<div class="modal-cover-placeholder" style="background:linear-gradient(160deg,${COVER_COLORS[(book.id||0)%COVER_COLORS.length].join(",")});height:100%"><div class="modal-cover-placeholder-text">${esc(book.title)}</div></div>`}
      </div>
      <div class="modal-meta" style="flex:1;min-width:0">
        <h2>${esc(book.title)}</h2>
        <div class="modal-author">by ${esc(book.author)}</div>
        <div class="modal-badges">
          <span class="status-badge ${cfg.cls}" style="position:static">${esc(book.status)}</span>
          ${book.genre?`<span class="genre-tag">${esc(book.genre)}</span>`:""}
        </div>
        ${book.description?`<div class="modal-desc">${esc(book.description)}</div>`:""}
        <div class="modal-details">
          <div class="detail-item"><label>Pages</label><span>${book.pages?Number(book.pages).toLocaleString():"—"}</span></div>
          <div class="detail-item"><label>Progress</label><span>${Number(book.currentPage)||0} / ${Number(book.pages)||"?"}</span></div>
          ${book.startDate?`<div class="detail-item"><label>Started</label><span>${esc(book.startDate)}</span></div>`:""}
          ${book.finishDate?`<div class="detail-item"><label>Finished</label><span>${esc(book.finishDate)}</span></div>`:""}
        </div>
      </div>
    </div>
    <div class="modal-body">
      <div class="modal-section">
        <div class="modal-section-title">Reading Progress</div>
        <div class="progress-big"><div class="progress-big-fill" id="mpb" style="width:0%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text3);margin-top:6px;font-weight:600">
          <span>${Number(book.currentPage)||0} pages read</span>
          <span style="color:${pColor}">${pct}%</span>
        </div>
      </div>
      <div class="modal-section">
        <div class="modal-section-title">Personal Rating</div>
        <div class="rating-display">
          ${stars}
          ${book.rating?`<span class="rating-number">${Number(book.rating)}/10</span>`:`<span style="color:var(--text3);font-size:14px;margin-left:10px;font-weight:600">Not rated yet</span>`}
        </div>
      </div>
      ${book.notes?`<div class="modal-section"><div class="modal-section-title">Notes</div><div class="notes-box">${esc(book.notes)}</div></div>`:""}
    </div>
    <div class="modal-actions">
      <button class="btn btn-danger" onclick="confirmDelete(${Number(id)})">Delete</button>
      <button class="btn btn-secondary" onclick="closeModal()">Close</button>
      <button class="btn btn-primary" onclick="closeModal();openEditForm(${Number(id)})">Edit Book</button>
    </div>
  </div>`;
  overlay.addEventListener("click",e=>{if(e.target===overlay)closeModal();});
  document.body.appendChild(overlay);
  document.body._modal=overlay;
  document.body.style.overflow="hidden";
  setTimeout(()=>{const el=document.getElementById("mpb");if(el)el.style.width=pct+"%";},120);
}

function closeModal(){
  cleanupSearch();
  formDirty = false;
  if(document.body._modal){document.body._modal.remove();document.body._modal=null;}
  document.body.style.overflow="";
}

/* ===== SHARE ===== */
async function openShare(){
  try{
    const data = await api("/api/share", { auth:true });
    renderShareModal(data.token||null);
  }catch(error){
    showToast(error.message||"Could not load sharing settings","error");
  }
}

function renderShareModal(shareToken){
  closeModal();
  const link=shareToken?new URL(`/share.html?t=${encodeURIComponent(shareToken)}`,location.origin).href:"";
  const overlay=document.createElement("div");
  overlay.className="modal-overlay";
  overlay.style.alignItems="center";
  overlay.innerHTML=`<div class="confirm-modal" style="max-width:460px">
    <h3>Share your library 🔗</h3>
    <p>${shareToken
      ?"Anyone with this link can view your books, ratings and notes. They cannot edit anything."
      :"Create a read-only link. Anyone with it can view your books, ratings and notes."}</p>
    ${shareToken?`<input id="share-link" class="auth-input" style="margin-bottom:22px" readonly aria-label="Share link">`:""}
    <div class="confirm-actions" style="flex-wrap:wrap">
      ${shareToken
        ?`<button class="btn btn-primary" id="copy-share-btn" onclick="copyShare()">Copy link</button>
           <button class="btn btn-danger" id="toggle-share-btn" onclick="toggleShare(false)">Stop sharing</button>`
        :`<button class="btn btn-primary" id="toggle-share-btn" onclick="toggleShare(true)">Create link</button>`}
      <button class="btn btn-secondary" onclick="closeModal()">Close</button>
    </div>
  </div>`;
  overlay.addEventListener("click",e=>{if(e.target===overlay)closeModal();});
  document.body.appendChild(overlay);
  document.body._modal=overlay;
  document.body.style.overflow="hidden";
  if(shareToken)overlay.querySelector("#share-link").value=link;
}

async function toggleShare(enable){
  const btn = document.getElementById('toggle-share-btn');
  setButtonBusy(btn, true, enable ? "Creating…" : "Stopping…");
  try{
    const data = await api("/api/share", { method: enable?"POST":"DELETE", auth:true });
    renderShareModal(data.token||null);
    showToast(enable?"Share link created":"Sharing turned off","success");
  }catch(error){
    showToast(error.message||"Could not update sharing","error");
  }finally{
    setButtonBusy(btn, false);
  }
}

async function copyShare(){
  const input=document.getElementById("share-link");
  if(!input)return;
  try{
    await navigator.clipboard.writeText(input.value);
    showToast("Link copied ✅","success");
  }catch{
    input.focus();
    input.select();
    showToast("Copy failed. Select and copy the link manually.","error");
  }
}

function confirmDelete(id){
  closeModal();
  const book=books.find(b=>b.id===id);
  if(!book) return;
  const overlay=document.createElement("div");
  overlay.className="modal-overlay";
  overlay.style.alignItems="center";
  overlay.innerHTML=`<div class="confirm-modal">
    <h3>Delete Book? 🗑️</h3>
    <p>Remove <strong>${esc(book.title)}</strong> from your library? This cannot be undone.</p>
    <div class="confirm-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-danger" onclick="deleteBook(${Number(id)})">Yes, Delete</button>
    </div>
  </div>`;
  overlay.addEventListener("click",e=>{if(e.target===overlay)closeModal();});
  document.body.appendChild(overlay);
  document.body._modal=overlay;
  document.body.style.overflow="hidden";
}

async function deleteBook(id){
  const btn = document.querySelector('.confirm-modal .btn-danger');
  setButtonBusy(btn, true, "Deleting…");
  try {
    await api(`/api/books/${id}`, { method:"DELETE", auth:true });
    closeModal();
    showToast("Book deleted", "success");
    await loadBooks();
  } catch (err) {
    showToast(err.message || "Could not delete book", "error");
  } finally {
    setButtonBusy(btn, false);
  }
}

/* ===== BOOK FORM ===== */
function openAddForm(){openSearchModal();}
function openEditForm(id){openBookForm(books.find(b=>b.id===id), id);}

let formDirty = false;
function markFormDirty(){ formDirty = true; }

function openBookForm(book, editId = null){
  closeModal();
  formDirty = false;
  const isEdit = editId != null;
  const overlay=document.createElement("div");
  overlay.className="modal-overlay";
  overlay.style.alignItems="flex-start";
  overlay.innerHTML=`<div class="form-modal">
    <div class="form-header">
      <h3>${isEdit?"Edit Book":"Add New Book"}</h3>
      <button class="close-btn" onclick="attemptCloseModal()">✕</button>
    </div>
    <div class="form-body" id="book-form-body">
      <div class="form-group"><label>Title <span class="req">*</span></label><input id="f-title" type="text" placeholder="Book title" maxlength="200" required value="${esc(book?.title||"")}"></div>
      <div class="form-row">
        <div class="form-group"><label>Author <span class="req">*</span></label><input id="f-author" type="text" placeholder="Author name" maxlength="200" required value="${esc(book?.author||"")}"></div>
        <div class="form-group"><label>Genre</label><input id="f-genre" type="text" placeholder="e.g. Fantasy" maxlength="80" value="${esc(book?.genre||"")}"></div>
      </div>
      <div class="form-group"><label>Description</label><textarea id="f-desc" placeholder="A brief description…" maxlength="4000">${esc(book?.description||"")}</textarea></div>
      <div class="form-row">
        <div class="form-group"><label>Total Pages</label><input id="f-pages" type="number" min="0" max="200000" placeholder="e.g. 400" value="${book?.pages||""}"></div>
        <div class="form-group"><label>Current Page</label><input id="f-current" type="number" min="0" max="200000" placeholder="e.g. 120" value="${book?.currentPage||0}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Status <span class="req">*</span></label>
          <select id="f-status">${["Reading","Completed","Plan to Read","On Hold","Dropped"].map(s=>`<option value="${esc(s)}" ${(book?.status||"Plan to Read")===s?"selected":""}>${esc(s)}</option>`).join("")}</select>
        </div>
        <div class="form-group"><label>Rating (1–10)</label><input id="f-rating" type="number" min="1" max="10" placeholder="e.g. 8" value="${book?.rating||""}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Start Date</label><input id="f-start" type="date" value="${esc(book?.startDate||"")}"></div>
        <div class="form-group"><label>Finish Date</label><input id="f-finish" type="date" value="${esc(book?.finishDate||"")}"></div>
      </div>
      <div class="form-group"><label>Personal Notes</label><textarea id="f-notes" placeholder="Your thoughts…" maxlength="4000">${esc(book?.notes||"")}</textarea></div>
      <div class="form-group"><label>Cover Image URL</label><input id="f-cover" type="url" placeholder="https://…" value="${esc(book?.coverUrl||"")}"></div>
      <p class="form-hint">Fields marked <span class="req">*</span> are required.</p>
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="attemptCloseModal()">Cancel</button>
      <button class="btn btn-primary" id="save-book-btn" onclick="saveBook(${isEdit?Number(editId):null})">${isEdit?"Save Changes":"Add to Library"}</button>
    </div>
  </div>`;
  overlay.addEventListener("click",e=>{if(e.target===overlay)attemptCloseModal();});
  document.body.appendChild(overlay);
  document.body._modal=overlay;
  document.body.style.overflow="hidden";

  // dirty tracking + smart status behavior
  overlay.querySelectorAll("input,textarea,select").forEach(el => {
    el.addEventListener("input", markFormDirty);
    el.addEventListener("change", markFormDirty);
  });
  const statusEl = overlay.querySelector("#f-status");
  const pagesEl = overlay.querySelector("#f-pages");
  const currentEl = overlay.querySelector("#f-current");
  const finishEl = overlay.querySelector("#f-finish");
  statusEl.addEventListener("change", () => {
    if (statusEl.value === "Completed") {
      if (pagesEl.value && (!currentEl.value || Number(currentEl.value) === 0)) currentEl.value = pagesEl.value;
      if (!finishEl.value) finishEl.value = new Date().toISOString().slice(0,10);
    }
  });
}

function attemptCloseModal() {
  if (formDirty) {
    const ok = confirm("Discard unsaved changes?");
    if (!ok) return;
  }
  formDirty = false;
  closeModal();
}

/* ===== BULK / LIBRARY TOOLS ===== */
function toggleBulkMode() {
  bulkMode = !bulkMode;
  if (!bulkMode) selectedBookIds.clear();
  render();
}

function toggleBookSelection(id) {
  if (selectedBookIds.has(id)) selectedBookIds.delete(id);
  else selectedBookIds.add(id);
  renderLibraryGrid();
}

function selectAllVisible() {
  getFilteredBooks().forEach(b => selectedBookIds.add(b.id));
  renderLibraryGrid();
}
function clearSelection() {
  selectedBookIds.clear();
  renderLibraryGrid();
}

function renderBulkBar(filtered) {
  const bar = document.getElementById("bulk-bar");
  if (!bar) return;
  if (!bulkMode) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  const count = selectedBookIds.size;
  bar.style.display = "flex";
  bar.innerHTML = `
    <div class="bulk-left">
      <strong>${count}</strong> selected
      <button class="link-btn" type="button" onclick="selectAllVisible()">Select visible</button>
      <button class="link-btn" type="button" onclick="clearSelection()">Clear</button>
    </div>
    <div class="bulk-actions">
      <select id="bulk-status" class="sort-select bulk-select">
        <option value="">Set status…</option>
        ${["Reading","Completed","Plan to Read","On Hold","Dropped"].map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join("")}
      </select>
      <button class="btn btn-secondary btn-sm" type="button" onclick="applyBulkStatus(this)">Apply status</button>
      <select id="bulk-rating" class="sort-select bulk-select">
        <option value="">Set rating…</option>
        ${Array.from({length:10},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join("")}
        <option value="clear">Clear rating</option>
      </select>
      <button class="btn btn-secondary btn-sm" type="button" onclick="applyBulkRating(this)">Apply rating</button>
      <button class="btn btn-secondary btn-sm" type="button" onclick="exportLibrary()">Export JSON</button>
      <label class="btn btn-secondary btn-sm import-label">Import JSON<input type="file" accept="application/json" onchange="importLibrary(event)" hidden></label>
    </div>`;
}

async function applyBulkStatus(btn) {
  const status = document.getElementById("bulk-status")?.value;
  if (!status) { showToast("Choose a status first", "error"); return; }
  const ids = [...selectedBookIds];
  if (!ids.length) { showToast("Select at least one book", "error"); return; }
  setButtonBusy(btn, true, "Applying…");
  try {
    for (const id of ids) {
      const book = books.find(b => b.id === id);
      if (!book) continue;
      const payload = { ...pickBookPayload(book), status };
      if (status === "Completed") {
        if (payload.pages > 0) payload.currentPage = payload.pages;
        if (!payload.finishDate) payload.finishDate = new Date().toISOString().slice(0,10);
      }
      await api(`/api/books/${id}`, { method:"PUT", auth:true, body: payload });
    }
    showToast("Status updated", "success");
    await loadBooks();
  } catch (err) {
    showToast(err.message || "Could not update books", "error");
  } finally {
    setButtonBusy(btn, false);
  }
}

async function applyBulkRating(btn) {
  const raw = document.getElementById("bulk-rating")?.value;
  if (!raw) { showToast("Choose a rating first", "error"); return; }
  const ids = [...selectedBookIds];
  if (!ids.length) { showToast("Select at least one book", "error"); return; }
  const rating = raw === "clear" ? null : Number(raw);
  setButtonBusy(btn, true, "Applying…");
  try {
    for (const id of ids) {
      const book = books.find(b => b.id === id);
      if (!book) continue;
      await api(`/api/books/${id}`, { method:"PUT", auth:true, body: { ...pickBookPayload(book), rating } });
    }
    showToast("Rating updated", "success");
    await loadBooks();
  } catch (err) {
    showToast(err.message || "Could not update books", "error");
  } finally {
    setButtonBusy(btn, false);
  }
}

function pickBookPayload(book) {
  return {
    title: book.title || "", author: book.author || "", genre: book.genre || "",
    description: book.description || "", pages: Number(book.pages)||0, currentPage: Number(book.currentPage)||0,
    status: book.status || "Plan to Read", rating: book.rating ?? null, notes: book.notes || "",
    startDate: book.startDate || "", finishDate: book.finishDate || "", coverUrl: book.coverUrl || "",
  };
}

function exportLibrary() {
  const data = books.map(pickBookPayload);
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), books: data }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "bookdex-library.json";
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  showToast("Library exported", "success");
}

async function importLibrary(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.books) ? parsed.books : null;
    if (!list) throw new Error("Invalid file format");
    let added = 0, skipped = 0, failed = 0;
    for (const item of list) {
      const payload = pickBookPayload(item);
      if (!payload.title || !payload.author) { skipped++; continue; }
      if (books.some(b => bookKey(b.title,b.author) === bookKey(payload.title,payload.author))) { skipped++; continue; }
      try {
        await api("/api/books", { method:"POST", auth:true, body: payload });
        added++;
      } catch { failed++; }
    }
    await loadBooks();
    showToast(`Import done: ${added} added, ${skipped} skipped, ${failed} failed`, failed ? "error" : "success");
  } catch (err) {
    showToast("Could not import file: " + (err.message || "invalid JSON"), "error");
  } finally {
    event.target.value = "";
  }
}

/* ===== MOBILE MORE NAV ===== */
function openMoreNav() {
  closeModal();
  const overlay=document.createElement("div");
  overlay.className="modal-overlay";
  overlay.style.alignItems="flex-end";
  overlay.innerHTML=`<div class="more-sheet">
    <div class="more-sheet-handle"></div>
    <h3 class="more-sheet-title">More</h3>
    <button class="more-sheet-item" onclick="closeModal();setView('Plan to Read')"><span class="dot" style="background:var(--purple)"></span>Plan to Read <span class="count">${books.filter(b=>b.status==='Plan to Read').length}</span></button>
    <button class="more-sheet-item" onclick="closeModal();setView('On Hold')"><span class="dot" style="background:#F59E0B"></span>On Hold <span class="count">${books.filter(b=>b.status==='On Hold').length}</span></button>
    <button class="more-sheet-item" onclick="closeModal();setView('Dropped')"><span class="dot" style="background:var(--pink)"></span>Dropped <span class="count">${books.filter(b=>b.status==='Dropped').length}</span></button>
    <button class="more-sheet-item" onclick="closeModal();setView('Completed')"><span class="dot" style="background:var(--teal)"></span>Completed <span class="count">${books.filter(b=>b.status==='Completed').length}</span></button>
    <button class="more-sheet-item" onclick="closeModal();setView('stats')"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>Statistics</button>
    <button class="more-sheet-item" onclick="closeModal();exportLibrary()"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Export library (JSON)</button>
    <label class="more-sheet-item import-label" style="margin:0"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>Import library (JSON)<input type="file" accept="application/json" onchange="importLibrary(event);closeModal()" hidden></label>
  </div>`;
  overlay.addEventListener("click",e=>{if(e.target===overlay)closeModal();});
  document.body.appendChild(overlay); document.body._modal=overlay; document.body.style.overflow="hidden";
}

/* ===== DISCOVER ===== */
let discoverQuery = "";
let discoverResults = [];
let discoverLoading = false;
let discoverError = "";
let discoverTimer = null;
let discoverAbort = null;
let discoverRefreshTimer = null;
let activeDiscoverChip = "Fantasy";
let discoverSeed = 0;
const DISCOVER_CHIPS = ["Fantasy", "Science Fiction", "History", "Biography", "Nature"];
const DISCOVER_TERMS = {
  "Fantasy": ["fantasy adventure", "epic fantasy", "magic fantasy", "fantasy quest", "mythic fantasy"],
  "Science Fiction": ["science fiction", "space opera", "sci fi classic", "dystopian science fiction", "cyberpunk"],
  "History": ["world history", "ancient history", "modern history", "history biography", "historical events"],
  "Biography": ["biography memoir", "famous biography", "life story memoir", "inspiring biography", "memoir"],
  "Nature": ["nature writing", "wildlife nature", "environment nature", "natural world", "nature science"],
};

function pickDiscoverTerm(chip) {
  const list = DISCOVER_TERMS[chip] || [chip];
  const idx = (discoverSeed++) % list.length;
  return list[idx];
}

function cleanupDiscover() {
  if (discoverTimer) { clearTimeout(discoverTimer); discoverTimer = null; }
  if (discoverAbort) { discoverAbort.abort(); discoverAbort = null; }
  if (discoverRefreshTimer) { clearInterval(discoverRefreshTimer); discoverRefreshTimer = null; }
}

function startDiscoverAutoRefresh() {
  if (discoverRefreshTimer) clearInterval(discoverRefreshTimer);
  discoverRefreshTimer = setInterval(() => {
    if (currentView !== "discover") return;
    if (discoverLoading) return;
    if (document.hidden) return;
    // Rotate chip-based discovery so results change over time; keep manual typed queries as-is.
    if (activeDiscoverChip) {
      const term = pickDiscoverTerm(activeDiscoverChip);
      discoverQuery = term;
      const input = document.getElementById("discover-input");
      if (input) input.value = term;
      runDiscoverSearch(term, { silent: true });
      return;
    }
    const q = String(discoverQuery || "").trim();
    if (q.length < 2) return;
    runDiscoverSearch(q, { silent: true });
  }, 45000);
}

function renderDiscover(page) {
  const chips = DISCOVER_CHIPS.map((chip) => {
    const active = activeDiscoverChip === chip ? "active" : "";
    return `<button class="chip ${active}" type="button" onclick="selectDiscoverChip('${esc(chip)}')">${esc(chip)}</button>`;
  }).join("");

  page.innerHTML = `
    <div class="page-header discover-head">
      <div>
        <h1 class="page-title">Discover</h1>
        <p class="page-subtitle">Find your next read from the public book catalog.</p>
      </div>
      <button class="btn btn-secondary" type="button" id="discover-refresh-btn" onclick="refreshDiscover()">↻ Refresh</button>
    </div>
    <div class="discover-controls">
      <div class="discover-search">
        <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <input id="discover-input" type="text" placeholder="Search by title, author, or ISBN" value="${esc(discoverQuery)}">
      </div>
      <div class="chip-row" id="discover-chips">${chips}</div>
      <div class="discover-meta-row">
        <span id="discover-query-label" class="discover-query-label"></span>
        <div class="discover-source-filters">
          <button class="chip chip-sm ${discoverSource==='all'?'active':''}" data-source="all" type="button" onclick="setDiscoverSource('all')">All</button>
          <button class="chip chip-sm ${discoverSource==='google'?'active':''}" data-source="google" type="button" onclick="setDiscoverSource('google')">Google Books</button>
          <button class="chip chip-sm ${discoverSource==='openlibrary'?'active':''}" data-source="openlibrary" type="button" onclick="setDiscoverSource('openlibrary')">Open Library</button>
        </div>
      </div>
    </div>
    <div id="discover-status" class="discover-status" style="display:none"></div>
    <div class="discover-grid" id="discover-grid"></div>
  `;

  const input = document.getElementById("discover-input");
  input.addEventListener("input", () => {
    discoverQuery = input.value;
    activeDiscoverChip = "";
    discoverOffset = 0; discoverHasMore = false;
    updateDiscoverChips();
    scheduleDiscoverSearch(discoverQuery);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (discoverTimer) { clearTimeout(discoverTimer); discoverTimer = null; }
      runDiscoverSearch(discoverQuery);
    }
  });

  // Initial load: show chip results or existing results
  if (discoverResults.length > 0) {
    renderDiscoverResults();
    setDiscoverStatus("");
    updateDiscoverQueryLabel(discoverQuery);
  } else {
    renderDiscoverSkeleton();
    const q = (discoverQuery || activeDiscoverChip || "").trim();
    if (q) {
      const initial = activeDiscoverChip && !discoverQuery ? pickDiscoverTerm(activeDiscoverChip) : q;
      discoverQuery = initial;
      discoverOffset = 0; discoverHasMore = false;
      if (input) input.value = initial;
      runDiscoverSearch(initial);
    } else {
      setDiscoverStatus("Search for a book or pick a subject to get started.");
      updateDiscoverQueryLabel("");
    }
  }
  startDiscoverAutoRefresh();
  updateNavActive();
}

function updateDiscoverChips() {
  const row = document.getElementById("discover-chips");
  if (!row) return;
  row.querySelectorAll(".chip").forEach((btn) => {
    btn.classList.toggle("active", btn.textContent === activeDiscoverChip);
  });
}

function selectDiscoverChip(chip) {
  activeDiscoverChip = chip;
  const term = pickDiscoverTerm(chip);
  discoverQuery = term;
  discoverOffset = 0;
  discoverHasMore = false;
  const input = document.getElementById("discover-input");
  if (input) input.value = term;
  updateDiscoverChips();
  if (discoverTimer) { clearTimeout(discoverTimer); discoverTimer = null; }
  runDiscoverSearch(term);
}

function scheduleDiscoverSearch(value) {
  if (discoverTimer) { clearTimeout(discoverTimer); discoverTimer = null; }
  const q = String(value || "").trim();
  if (q.length < 2) {
    cleanupDiscover();
    discoverResults = [];
    renderDiscoverResults();
    setDiscoverStatus("Type at least 2 characters to search.");
    return;
  }
  setDiscoverStatus("Searching…");
  discoverTimer = setTimeout(() => runDiscoverSearch(q), 400);
}

function setDiscoverStatus(msg, isError) {
  const el = document.getElementById("discover-status");
  const grid = document.getElementById("discover-grid");
  if (!el) return;
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
    el.className = "discover-status";
    if (grid) grid.style.display = "";
    return;
  }
  el.textContent = msg;
  el.className = "discover-status" + (isError ? " error" : "");
  el.style.display = "block";
  if (grid) grid.style.display = "none";
}

let discoverOffset = 0;
let discoverHasMore = false;

async function runDiscoverSearch(q, opts = {}) {
  const query = String(q || "").trim();
  if (query.length < 2) {
    setDiscoverStatus("Type at least 2 characters to search.");
    return;
  }
  if (discoverAbort) discoverAbort.abort();
  const controller = new AbortController();
  discoverAbort = controller;
  discoverLoading = true;
  updateDiscoverQueryLabel(query);
  if (!opts.silent && !opts.append) { setDiscoverStatus(""); renderDiscoverSkeleton(); }
  try {
    const offset = opts.append ? discoverOffset : 0;
    const data = await api(`/api/search?q=${encodeURIComponent(query)}&offset=${offset}`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) {
      if (opts.append) { discoverHasMore = false; renderDiscoverResults(); return; }
      if (!opts.silent) {
        discoverResults = [];
        discoverHasMore = false;
        renderDiscoverResults();
        setDiscoverStatus("No matches found. Try a different search or subject.");
      }
      return;
    }
    const source = data.source === "openlibrary" ? "openlibrary" : "google";
    const mapped = results.map(r => ({ ...r, _source: source }));
    if (opts.append) {
      const seen = new Set(discoverResults.map(r => r.key));
      discoverResults = discoverResults.concat(mapped.filter(r => !seen.has(r.key)));
    } else {
      discoverResults = mapped;
    }
    discoverOffset = (opts.append ? offset : 0) + 10;
    discoverHasMore = results.length === 10 && discoverOffset < 200;
    renderDiscoverResults();
    if (!opts.silent) setDiscoverStatus("");
  } catch (err) {
    if (err && err.name === "AbortError") return;
    if (!opts.silent) {
      if (!opts.append) { discoverResults = []; renderDiscoverResults(); }
      setDiscoverStatus(err.message || "Couldn't reach book search. Check your connection and try again.", true);
    }
  } finally {
    if (discoverAbort === controller) discoverAbort = null;
    discoverLoading = false;
  }
}

async function loadMoreDiscover() {
  const btn = document.getElementById('discover-more-btn');
  setButtonBusy(btn, true, 'Loading…');
  try {
    await runDiscoverSearch(discoverQuery || activeDiscoverChip, { append: true, silent: true });
  } finally {
    setButtonBusy(btn, false);
  }
}

function updateDiscoverQueryLabel(q) {
  const el = document.getElementById("discover-query-label");
  if (!el) return;
  const term = String(q || "").trim();
  el.textContent = term ? `Showing results for “${term}”` : "Pick a subject or search to discover books.";
}

function setDiscoverSource(source) {
  discoverSource = source;
  document.querySelectorAll(".discover-source-filters .chip").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.source === source);
  });
  renderDiscoverResults();
}

function refreshDiscover() {
  const btn = document.getElementById("discover-refresh-btn");
  setButtonBusy(btn, true, "Refreshing…");
  if (activeDiscoverChip) {
    const term = pickDiscoverTerm(activeDiscoverChip);
    discoverQuery = term;
    const input = document.getElementById("discover-input");
    if (input) input.value = term;
  }
  discoverOffset = 0; discoverHasMore = false;
  const q = (discoverQuery || activeDiscoverChip || "").trim();
  if (!q) { setButtonBusy(btn,false); setDiscoverStatus("Pick a subject or type a search term first."); return; }
  runDiscoverSearch(q).finally(() => setButtonBusy(btn, false));
}

function renderDiscoverSkeleton() {
  const grid = document.getElementById("discover-grid");
  if (!grid) return;
  grid.style.display = "";
  grid.innerHTML = Array.from({length:8}).map(()=>`
    <div class="discover-card skeleton-card" aria-hidden="true">
      <div class="discover-cover skeleton"></div>
      <div class="discover-body">
        <div class="skeleton skeleton-line" style="width:80%;height:16px"></div>
        <div class="skeleton skeleton-line" style="width:55%;height:12px"></div>
        <div class="skeleton skeleton-line" style="width:40%;height:12px"></div>
        <div class="skeleton skeleton-line" style="width:100%;height:38px;margin-top:12px;border-radius:14px"></div>
      </div>
    </div>`).join("");
}

function getVisibleDiscoverResults() {
  if (discoverSource === "all") return discoverResults;
  return discoverResults.filter(r => r._source === discoverSource);
}

function renderDiscoverResults() {
  const grid = document.getElementById("discover-grid");
  if (!grid) return;
  const visible = getVisibleDiscoverResults();
  grid.style.display = visible.length ? "" : "none";
  if (!visible.length && discoverResults.length) {
    grid.style.display = "none";
    setDiscoverStatus("No results from this source. Try another source filter.");
    return;
  }
  grid.innerHTML = visible.map((r, i) => renderDiscoverCard(r, i)).join("") + (discoverHasMore && discoverSource === 'all' ? `
    <div class="discover-more-wrap">
      <button class="btn btn-secondary" id="discover-more-btn" type="button" onclick="loadMoreDiscover()">Load more results</button>
    </div>` : "");
}

function renderDiscoverCard(r, index) {
  // index is index within visible list; store key on element via data
  const title = esc(r.title || "Untitled");
  const author = esc(r.author || "Unknown author");
  const year = r.publishedDate ? esc(String(r.publishedDate)) : "";
  const pages = r.pages ? `${Number(r.pages)} pages` : "";
  const meta = [year, pages].filter(Boolean).join(" · ");
  const initial = esc((r.title || "?").trim().charAt(0).toUpperCase() || "?");
  const coverUrl = safeCoverUrl(r.coverUrl);
  const cover = coverUrl
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div class="book-cover-placeholder" style="display:none;background:linear-gradient(160deg,#6F9B82,#2F6B4F);height:100%"><div class="placeholder-title">${initial}</div></div>`
    : `<div class="book-cover-placeholder" style="background:linear-gradient(160deg,#6F9B82,#2F6B4F);height:100%"><div class="placeholder-title">${initial}</div></div>`;
  const inLib = isBookInLibrary(r);
  const source = r._source === "openlibrary" ? "Open Library" : "Google Books";
  const sourceClass = r._source === "openlibrary" ? "ol" : "gb";
  const desc = esc((r.description || "").slice(0, 140) + ((r.description || "").length > 140 ? "…" : ""));
  const genre = esc(r.genre || "");
  const key = esc(r.key || String(index));
  return `<div class="discover-card">
    <div class="discover-cover">${cover}</div>
    <div class="discover-body">
      <div class="discover-topline">
        <span class="source-badge ${sourceClass}">${source}</span>
        ${genre ? `<span class="discover-genre">${genre}</span>` : ""}
      </div>
      <div class="discover-title">${title}</div>
      <div class="discover-author">${author}</div>
      <div class="discover-meta">${meta || "&nbsp;"}</div>
      ${desc ? `<p class="discover-desc">${desc}</p>` : `<p class="discover-desc muted">No description available.</p>`}
      <div class="discover-add">
        <button class="btn ${inLib ? "btn-secondary added-btn" : "btn-primary"}" type="button" ${inLib ? "disabled" : ""} onclick="addDiscoverByKey('${key}')">${inLib ? "✓ In your library" : "Add to library"}</button>
      </div>
    </div>
  </div>`;
}

function addDiscoverByKey(key) {
  const r = discoverResults.find(x => String(x.key) === String(key)) || getVisibleDiscoverResults().find(x => String(x.key) === String(key));
  if (!r) return;
  if (isBookInLibrary(r)) { showToast("Already in your library", "error"); return; }
  openBookForm({
    title: r.title || "",
    author: r.author || "",
    genre: r.genre || "",
    description: r.description || "",
    pages: r.pages || 0,
    coverUrl: safeCoverUrl(r.coverUrl) || "",
    status: "Plan to Read",
    currentPage: 0,
    rating: null,
    notes: "",
    startDate: "",
    finishDate: "",
    isbn: r.isbn || "",
  });
}

/* ===== SEARCH (Add Book) ===== */
let searchTimer = null;
let searchAbort = null;
let lastSearchResults = [];

function cleanupSearch() {
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  if (searchAbort) { searchAbort.abort(); searchAbort = null; }
}

function openSearchModal() {
  closeModal();
  lastSearchResults = [];
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.style.alignItems = "flex-start";
  overlay.innerHTML = `<div class="search-modal" role="dialog" aria-modal="true" aria-label="Add a book">
    <div class="search-head">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">
        <div>
          <h3>Add a book</h3>
          <p>Search by title, author, or ISBN.</p>
        </div>
        <button class="close-btn" onclick="closeModal()" aria-label="Close">✕</button>
      </div>
    </div>
    <div class="search-field">
      <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
      <input id="book-search-input" type="text" placeholder="Try “Piranesi”, “Ursula K. Le Guin”, or an ISBN" autocomplete="off">
    </div>
    <div class="search-results" id="search-results">
      <div class="search-hint">Type at least 2 characters to search.</div>
    </div>
    <div class="search-footer">
      <span class="search-attr">Book data from Google Books and Open Library.</span>
      <button class="search-manual" type="button" onclick="openManualAdd()">Enter details manually</button>
    </div>
  </div>`;
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(); });
  document.body.appendChild(overlay);
  document.body._modal = overlay;
  document.body.style.overflow = "hidden";

  const input = overlay.querySelector("#book-search-input");
  input.addEventListener("input", () => scheduleBookSearch(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
  setTimeout(() => input.focus(), 50);
}

function scheduleBookSearch(value) {
  const q = String(value || "").trim();
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  if (searchAbort) { searchAbort.abort(); searchAbort = null; }
  const box = document.getElementById("search-results");
  if (!box) return;
  if (q.length < 2) {
    box.innerHTML = `<div class="search-hint">Type at least 2 characters to search.</div>`;
    return;
  }
  box.innerHTML = `<div class="search-hint">Searching…</div>`;
  searchTimer = setTimeout(() => runBookSearch(q), 400);
}

async function runBookSearch(q) {
  const box = document.getElementById("search-results");
  if (!box) return;
  if (searchAbort) searchAbort.abort();
  const controller = new AbortController();
  searchAbort = controller;
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (controller.signal.aborted) return;
    if (!res.ok) {
      box.innerHTML = `<div class="search-hint error">${esc(data.error || "Book search is unavailable right now.")}</div>`;
      return;
    }
    const results = Array.isArray(data.results) ? data.results : [];
    lastSearchResults = results;
    if (!results.length) {
      box.innerHTML = `<div class="search-hint">No matches found. Try a different title, author, or ISBN — or enter the details manually.</div>`;
      return;
    }
    box.innerHTML = results.map((r, i) => renderSearchResult(r, i)).join("");
  } catch (err) {
    if (err && err.name === "AbortError") return;
    box.innerHTML = `<div class="search-hint error">Couldn't reach book search. Check your connection and try again, or enter details manually.</div>`;
  } finally {
    if (searchAbort === controller) searchAbort = null;
  }
}

function renderSearchResult(r, index) {
  const title = esc(r.title || "Untitled");
  const author = esc(r.author || "Unknown author");
  const facts = [];
  if (r.publishedDate) facts.push(esc(r.publishedDate));
  if (r.pages) facts.push(`${Number(r.pages)} pages`);
  const inLib = isBookInLibrary(r);
  if (inLib) facts.push('<span class="in-lib-pill">Already in library</span>');
  const factsHtml = facts.length ? `<div class="search-facts">${facts.map(f=>f.startsWith('<')?f:`<span>${f}</span>`).join("")}</div>` : "";
  const coverUrl = safeCoverUrl(r.coverUrl);
  const initial = esc((r.title || "?").trim().charAt(0).toUpperCase() || "?");
  const thumb = coverUrl
    ? `<img class="search-thumb" src="${esc(coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div class="search-thumb-fallback" style="display:none;background:linear-gradient(160deg,#6F9B82,#2F6B4F)">${initial}</div>`
    : `<div class="search-thumb-fallback" style="background:linear-gradient(160deg,#6F9B82,#2F6B4F)">${initial}</div>`;
  return `<div class="search-result" role="button" tabindex="0" onclick="chooseSearchResult(${index})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();chooseSearchResult(${index});}">
    ${thumb}
    <div class="search-copy">
      <div class="search-title">${title}</div>
      <div class="search-author">${author}</div>
      ${factsHtml}
    </div>
    ${inLib ? '<span class="search-added-mark">✓ Added</span>' : ''}
  </div>`;
}

function chooseSearchResult(index) {
  const r = lastSearchResults[index];
  if (!r) return;
  const prefill = {
    title: r.title || "",
    author: r.author || "",
    genre: r.genre || "",
    description: r.description || "",
    pages: r.pages || 0,
    coverUrl: safeCoverUrl(r.coverUrl) || "",
    status: "Plan to Read",
    currentPage: 0,
    rating: null,
    notes: "",
    startDate: "",
    finishDate: "",
    isbn: r.isbn || "",
  };
  openBookForm(prefill);
}

function openManualAdd() {
  openBookForm(null);
}

function readBookForm() {
  const title=document.getElementById("f-title").value.trim();
  const author=document.getElementById("f-author").value.trim();
  const genre=document.getElementById("f-genre").value.trim();
  const description=document.getElementById("f-desc").value.trim();
  const pagesRaw=document.getElementById("f-pages").value;
  const currentRaw=document.getElementById("f-current").value;
  const status=document.getElementById("f-status").value;
  const ratingRaw=document.getElementById("f-rating").value;
  const notes=document.getElementById("f-notes").value.trim();
  const startDate=document.getElementById("f-start").value;
  const finishDate=document.getElementById("f-finish").value;
  const coverUrl=document.getElementById("f-cover").value.trim();

  if(!title) return { error: "Title is required." };
  if(!author) return { error: "Author is required." };

  const pages = pagesRaw === "" ? 0 : Number(pagesRaw);
  const currentPage = currentRaw === "" ? 0 : Number(currentRaw);
  const rating = ratingRaw === "" ? null : Number(ratingRaw);

  if (!Number.isInteger(pages) || pages < 0 || pages > 200000) return { error: "Total pages must be a whole number between 0 and 200000." };
  if (!Number.isInteger(currentPage) || currentPage < 0 || currentPage > 200000) return { error: "Current page must be a whole number between 0 and 200000." };
  if (pages > 0 && currentPage > pages) return { error: "Current page cannot be greater than total pages." };
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) return { error: "Rating must be a whole number from 1 to 10." };
  if (coverUrl && !safeCoverUrl(coverUrl)) return { error: "Cover URL must be a valid http(s) URL." };
  if (startDate && finishDate && startDate > finishDate) return { error: "Finish date cannot be before start date." };

  return { data: { title, author, genre, description, pages, currentPage, status, rating, notes, startDate, finishDate, coverUrl } };
}

async function saveBook(editId){
  if (saveInFlight) return;
  const parsed = readBookForm();
  if (parsed.error) { showToast(parsed.error, "error"); return; }
  const data = parsed.data;

  // duplicate detection on manual add
  if (!editId) {
    const dup = books.find(b => bookKey(b.title,b.author) === bookKey(data.title,data.author));
    if (dup) {
      const ok = confirm(`"${dup.title}" by ${dup.author || "Unknown author"} is already in your library. Add it anyway?`);
      if (!ok) return;
    }
  }

  const btn = document.getElementById("save-book-btn");
  setButtonBusy(btn, true, editId ? "Saving…" : "Adding…");
  saveInFlight = true;
  try {
    if (editId) {
      await api(`/api/books/${editId}`, { method:"PUT", auth:true, body:data });
      showToast("Book updated", "success");
    } else {
      await api("/api/books", { method:"POST", auth:true, body:data });
      showToast("Book added", "success");
    }
    formDirty = false;
    closeModal();
    await loadBooks();
  } catch (err) {
    showToast(err.message || "Could not save book", "error");
  } finally {
    saveInFlight = false;
    setButtonBusy(btn, false);
  }
}

/* ===== TOAST ===== */
function showToast(msg,type="success"){
  const t=document.createElement("div");
  t.className=`toast ${type}`;
  t.innerHTML=`<div class="toast-dot"></div>${msg}`;
  document.body.appendChild(t);
  setTimeout(()=>t.style.opacity="0",2500);
  setTimeout(()=>t.remove(),2800);
}
