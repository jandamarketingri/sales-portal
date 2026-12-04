// ==========================================================
// NEXCOM ORDERING ENGINE
// Shared by souvenirs.html and navy-pride.html (Local Navy Pride).
// Each shell page sets window.NEXCOM_CONFIG before loading this
// file — that's the only thing that differs between the two.
//
// Expected NEXCOM_CONFIG shape:
// {
//   customerLabel: 'Souvenirs',        // display name
//   prefix: 'SVN',                     // SKU prefix, also used as cart/PO tag
//   orderType: 'souvenirs',            // matches a future Post.gs processXOrder()
//   poTypeCode: 'V',                   // single char for generatePONumber(), must
//                                      // not collide with existing M/W/S/A codes
//   productsCsvUrl: '',                // published Google Sheet CSV — see README.
//                                      // Leave blank to run on embedded DEMO data.
//   colorsJsonUrl: 'garment-colors.json',
//   artAccount: 'Souvenir',            // art list comes live from the NEXCOM script:
//                                      // this rep's approved art requests for this
//                                      // account + the whole Art Library. (artCsvUrl
//                                      // is only used when artAccount isn't set.)
//   artCsvUrl: 'art-index.csv',        // old demo list, see art-index-template.csv
//   orderSubmissionUrl: '',            // same Apps Script POST endpoint as apparel.html
//   logo: 'nex-logo.jpg'
// }
// ==========================================================

// Role shown next to the person's name in the top bar. Blank role on the login sheet = a sales rep.
function portalRoleLabel(role) {
    var r = String(role || '').trim(), k = r.toLowerCase();
    if (!k || k === 'user') return 'Sales Rep';
    return { 'admin': 'Admin', 'art admin': 'Art Admin', 'art': 'Art', 'licensing': 'Licensing' }[k] || r;
}
function portalRoleTag(role, onDark) {
    var t = portalRoleLabel(role).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return '<span class="portal-role-tag" style="display:inline-block;margin-left:7px;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:700;letter-spacing:.2px;vertical-align:1px;' +
        (onDark ? 'background:rgba(255,255,255,.25);color:#fff;' : 'background:#f1eaf7;color:#764ba2;') + '">' + t + '</span>';
}

var CFG = window.NEXCOM_CONFIG || {};
var colorData = {};
var artIndex = [];
var gridGroups = {};      // garmentType -> { label, tiers: { 'range-loc': record } }
var hardgoods = [];       // flat list
var categories = [];      // ordered list of hardgood categories present
var cart = [];

var SIZE_ORDER = ['S', 'M', 'L', 'XL', '2XL'];

// ---------------------------------------------------------
// Auth guard — same pattern as the hub pages. Gates on the
// NEXCOM program, not on Souvenirs/Local Navy Pride individually;
// both sub-catalogs share one program-level permission today.
// ---------------------------------------------------------
function requireAuth() {
    var authData = sessionStorage.getItem('salesPortalAuth');
    if (!authData) { window.location.href = 'login.html'; return null; }
    try {
        var auth = JSON.parse(authData);
        var isAdmin = auth.role === 'Admin';
        var isSupport = /^(sales )?support$/i.test(String(auth.role || '').trim());
        var programs = auth.programs || [];
        if (!isAdmin && !isSupport && programs.indexOf('NEXCOM') === -1) {
            window.location.href = 'index.html';
            return null;
        }
        return auth;
    } catch (e) {
        sessionStorage.removeItem('salesPortalAuth');
        window.location.href = 'login.html';
        return null;
    }
}

function renderTopBar(auth) {
    var bar = '<div style="position:fixed;top:20px;right:20px;background:white;padding:10px 20px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.2);display:flex;gap:10px;align-items:center;z-index:1000;">' +
        '<span style="color:#666;font-size:14px;">👤 ' + auth.name + portalRoleTag(auth.role) + '</span>' +
        '<button type="button" onclick="openCart()" style="background:#2e7d32;color:white;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:700;font-size:14px;">🛒 My Cart <span id="topCartBadge" style="display:inline-block;min-width:18px;margin-left:4px;padding:1px 7px;border-radius:10px;background:white;color:#2e7d32;font-size:12px;">0</span></button>' +
        '<a href="nexcom-hub.html" style="background:#667eea;color:white;padding:6px 12px;border-radius:4px;text-decoration:none;font-size:14px;font-weight:600;">⇄ NEXCOM Hub</a>' +
        '<a href="nexcom-orders.html" style="background:#764ba2;color:white;padding:6px 12px;border-radius:4px;text-decoration:none;font-size:14px;font-weight:600;">📋 My Orders</a>' +
        '<button onclick="logoutNexcom()" style="background:#dc3545;color:white;border:none;padding:6px 12px;border-radius:4px;cursor:pointer;font-weight:600;">Logout</button>' +
        '</div>';
    $('body').append(bar);
    // A bigger cart button at the bottom right, too.
    $('<style>').text('.cart-fab { padding: 18px 30px !important; font-size: 19px !important; bottom: 28px !important; right: 28px !important; }' +
        '.cart-fab #cartBadge { font-size: 15px !important; }').appendTo('head');
}
function logoutNexcom() {
    if (confirm('Are you sure you want to log out?')) {
        sessionStorage.removeItem('salesPortalAuth');
        window.location.href = 'login.html';
    }
}

// ---------------------------------------------------------
// CSV parsing (quoted-field aware — descriptions contain
// inch marks as escaped quotes, e.g. "SVN 8"" OREO...")
// ---------------------------------------------------------
function parseCSV(text) {
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    for (var i = 0; i < text.length; i++) {
        var c = text[i], next = text[i + 1];
        if (inQuotes) {
            if (c === '"' && next === '"') { field += '"'; i++; }
            else if (c === '"') { inQuotes = false; }
            else { field += c; }
        } else {
            if (c === '"') { inQuotes = true; }
            else if (c === ',') { row.push(field); field = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && next === '\n') i++;
                row.push(field); field = '';
                if (row.length > 1 || row[0] !== '') rows.push(row);
                row = [];
            } else { field += c; }
        }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
}

// ---------------------------------------------------------
// Load products, colors, and art index. All three fall back
// to small embedded demo data when a URL isn't configured yet,
// so this same file also serves as a working preview.
// ---------------------------------------------------------
function loadEverything() {
    // Defaults set eagerly, up front — real data (if it loads) overwrites
    // these; any failure mode (404, CSP block, timeout, malformed JSON)
    // just leaves the safe default in place instead of an empty {}/[].
    colorData = DEMO_COLOR_DATA;
    artIndex = DEMO_ART_INDEX;

    // Products render on their own timeline — the tab bar and every card
    // depend only on this, not on colors or art, so there's no reason to
    // make them wait on each other (and doing so was the previous bug).
    var productsTask = CFG.productsCsvUrl
        ? $.get(CFG.productsCsvUrl).then(function (text) { buildProducts(parseCSV(text)); })
        : $.Deferred(function (d) { buildProducts(DEMO_PRODUCT_ROWS); d.resolve(); }).promise();
    productsTask.always(function () { renderCatalog(); });

    // Colors and art load in parallel, independently. Note: .then(success, failure)
    // here, not .done().fail() — jQuery's .fail() runs as a side effect but does NOT
    // change the underlying request's rejected state, so a fast 404 on this fetch was
    // previously short-circuiting $.when() before the (slower) products fetch finished.
    // .then(success, failure) genuinely recovers to a resolved state when the failure
    // handler doesn't rethrow, which is what "fall back to demo data" actually needs.
    var sideTasks = [];
    if (CFG.colorsJsonUrl) {
        sideTasks.push($.getJSON(CFG.colorsJsonUrl).then(
            function (json) { colorData = json; },
            function () { console.warn('garment-colors.json failed to load — using embedded demo colors instead.'); }
        ));
    }
    if (CFG.artAccount && CFG.orderSubmissionUrl) {
        artIndex = [];
        sideTasks.push(loadPortalArt());
    } else if (CFG.artCsvUrl) {
        sideTasks.push($.get(CFG.artCsvUrl).then(
            function (text) { artIndex = buildArtIndex(parseCSV(text)); },
            function () { console.warn('art-index.csv failed to load — using embedded demo art list instead.'); }
        ));
    }
    if (sideTasks.length) {
        $.when.apply($, sideTasks).always(function () {
            // Colors/art may land after the catalog's first paint (e.g. a big
            // product list is still the slowest fetch) — refresh whichever tab
            // is currently open so real colors/art show without a manual click.
            var active = $('.cat-tab.active').attr('data-cat') || 'APPAREL';
            if ($('.cat-tab').length) selectCategory(active);
        });
    }
}

function buildProducts(rows) {
    gridGroups = {};
    hardgoods = [];
    var seenCategories = {};
    categories = [];

    for (var i = 1; i < rows.length; i++) { // skip header
        var c = rows[i];
        if (!c || !c[0]) continue;
        var rec = {
            baseSKU: c[0], description: c[1],
            images: [c[2], c[3], c[4]].filter(Boolean),
            prices: { S: c[5], M: c[6], L: c[7], XL: c[8], '2XL': c[9] },
            keywords: c[10], isCustom: c[11] === 'YES',
            category: c[12], productType: c[13],
            garmentType: c[14], colorRange: c[15], locCount: c[16],
            colorAttribute: c[17], requiresArt: c[18] === 'YES',
            skus: { S: c[19], M: c[20], L: c[21], XL: c[22], '2XL': c[23] }
        };

        if (rec.productType === 'GRID_TEE') {
            // The products sheet lists the 3-5 Color 1 Loc long sleeve as "-SM" under Small and
            // nothing under Medium, so Medium couldn't be ordered. Use the item's own size SKUs.
            var smallSku = String(rec.skus.S || '');
            if (/-SM$/i.test(smallSku) && !rec.skus.M) {
                rec.skus.S = rec.baseSKU + '-S';
                rec.skus.M = rec.baseSKU + '-M';
            }
            var g = gridGroups[rec.garmentType] || (gridGroups[rec.garmentType] = { label: garmentLabel(rec.garmentType), tiers: {} });
            g.tiers[rec.colorRange + '-' + rec.locCount] = rec;
        } else {
            rec.skus.OS = erpSku(rec.skus.S || rec.baseSKU);   // the one SKU an order line sends
            hardgoods.push(rec);
            if (!seenCategories[rec.category]) { seenCategories[rec.category] = true; categories.push(rec.category); }
        }
    }
}

// SKUs as the ERP has them, where the products sheet spells them another way
// (Item_Aliases.xlsx, Dec 4 2026: the item codes built into the ERP).
var ERP_SKU_FIX = { 'SVN024-6146 ASST': 'SVN024-6146-AST', 'LNP024-6146 ASST': 'LNP024-6146 AST' };
function erpSku(sku) {
    sku = String(sku || '').trim();
    return ERP_SKU_FIX[sku.toUpperCase()] || sku;
}
/** The SKU an order line sends: the ERP item code for that item and size (rin-data.js), else the sheet's. */
function systemSku(style, size, sku) {
    var hit = typeof rinEntry === 'function' ? rinEntry(style, size, sku) : null;
    return hit && hit[3] ? String(hit[3]) : erpSku(sku);
}

function garmentLabel(key) {
    // NEXCOM's names (as on the MSA), with the garment in brackets where it helps.
    var labels = { TEE: "Men's Tee (Core Cotton)", LS: "Men's Long Sleeve Tee", MW: "Men's Performance Tee (Moisture Wick)",
                   FLC: "Men's Fleece Crew (Crewneck Sweatshirt)", HDY: "Men's Hoodie (Fleece Pullover)", MTNK: "Men's Tank", LTNK: "Ladies Tank" };
    return labels[key] || key;
}
/** Extra words the item finder matches for each garment (old names, everyday words). */
function garmentWords(key) {
    var w = { TEE: 'tee t-shirt shirt core cotton short sleeve', LS: 'long sleeve tee shirt core cotton', MW: 'performance moisture wick tee shirt dry',
              FLC: 'fleece crew crewneck sweatshirt sweater', HDY: 'hoodie hoody hooded sweatshirt fleece pullover',
              MTNK: 'tank top mens', LTNK: 'tank top womens women ladies' };
    return w[key] || '';
}

// ---------------------------------------------------------
// Art from the portal: approved art requests first, then the Art Library.
// ---------------------------------------------------------
// Two steps, so reps never wait on the (large) Art Library: approved art
// requests come first and are usable right away; the library is added when
// it arrives.
var artLoadState = 'idle';   // idle | loading | ready | failed   (approved requests)
var libLoadState = 'idle';   // idle | loading | ready | failed   (Art Library)
var artRequests = [], artLibrary = [];
function loadPortalArt() {
    var auth = {};
    try { auth = JSON.parse(sessionStorage.getItem('salesPortalAuth')) || {}; } catch (e) {}
    var me = String(auth.name || '').trim().toLowerCase();
    var ask = function (part) {
        return fetch(CFG.orderSubmissionUrl, { method: 'POST', body: JSON.stringify({ action: 'artOrderList', part: part, account: CFG.artAccount, email: auth.email, token: auth.token || '' }) })
            .then(function (r) { return r.json(); })
            .then(function (r) {
                if (r && r.sessionExpired) { sessionStorage.removeItem('salesPortalAuth'); window.location.href = 'login.html'; throw new Error('expired'); }
                if (!r || !r.success) throw new Error((r && r.message) || 'failed');
                return r;
            });
    };
    var rebuild = function () { artIndex = artRequests.concat(artLibrary); refreshOpenArtLists(); };
    artLoadState = 'loading'; libLoadState = 'loading';
    var d = $.Deferred();
    ask('requests').then(function (r) {
        var all = r.scope === 'all';
        artRequests = (r.requests || []).map(function (a) {
            var mine = !all || (a.rep && a.rep.trim().toLowerCase() === me);
            return { id: a.art, label: a.label, source: 'request', requestId: a.requestId, sketch: a.sketch, status: a.status,
                     rep: a.rep || '', thumbId: a.thumbId || '',
                     keywords: (a.label + ' ' + a.requestId + ' ' + (a.rep || '')).toLowerCase(),
                     tag: (mine ? 'Your request ' : (a.rep ? a.rep + ' · ' : 'Request ')) + a.requestId + (a.status === 'Ordered' ? ' · ordered before' : '') };
        });
        // An older script sends the library with the requests in one go.
        if (r.library) { artLibrary = libraryEntries(r.library); libLoadState = 'ready'; }
        artLoadState = 'ready'; rebuild(); d.resolve();
        if (libLoadState === 'ready') return;
        ask('library').then(function (l) { artLibrary = libraryEntries(l.library); libLoadState = 'ready'; rebuild(); })
            .catch(function (e) { console.warn('Could not load the Art Library: ' + e.message); libLoadState = 'failed'; refreshOpenArtLists(); });
    }).catch(function (e) {
        if (e.message === 'expired') return;
        console.warn('Could not load the art list: ' + e.message);
        artLoadState = 'failed'; libLoadState = 'failed'; d.resolve();
    });
    return d.promise();
}
function libraryEntries(list) {
    return (list || []).map(function (a) {
        return { id: a.art, label: a.label || '', source: 'library', thumbId: a.thumbId || '', requestId: '',
                 keywords: ((a.label || '') + ' ' + (a.folder || '')).toLowerCase(), tag: 'Art Library' + (a.folder ? ' · ' + a.folder : '') };
    });
}
// ---------------------------------------------------------
// Catalog designs (catalog-designs.js): ready-made art from the NEXCOM
// catalogs. They show first in the Artwork box, only on the items they go on.
// ---------------------------------------------------------
var catalogArt = null;
// The ERP needs the licensing suffix on catalog art #s: _XX for Souvenirs, _NY for Local Navy Pride.
// (A page can set its own with NEXCOM_CONFIG.artSuffix.)
function catalogArtSuffix() { return CFG.artSuffix || { souvenirs: '_XX', 'navy-pride': '_NY' }[CFG.orderType] || ''; }
/** Art # as it goes on the order: the catalog number with the suffix, once (e.g. "BAT-4484_NY"). */
function erpArtId(id) {
    var sfx = catalogArtSuffix();
    id = String(id || '');
    return !sfx || !id || /_[A-Z]{2}$/i.test(id) ? id : id + sfx;
}
function catalogDesignList() {
    if (catalogArt) return catalogArt;
    var all = (window.CATALOG_DESIGNS || {})[CFG.orderType] || [];
    catalogArt = all.map(function (d) {
        return { id: d.id, erpId: erpArtId(d.id), label: d.label || '', source: 'catalog', img: d.img || [], th: d.th || '', styles: d.styles || null,
                 tier: d.tier || '', loc: d.loc || 0, requestId: '',
                 keywords: (d.id + ' ' + (d.label || '') + ' catalog').toLowerCase(),
                 tag: d.tier ? 'Catalog · prints as ' + d.tier + ' Color, ' + d.loc + ' Loc' : 'Catalog design' };
    });
    return catalogArt;
}
/** Item number without the SVN/LNP prefix, e.g. "LNPPC06" → "PC06". */
function styleCore(baseSKU) { return String(baseSKU || '').replace(/^(SVN|LNP)/i, '').toUpperCase(); }
/** Catalog designs for one card: any apparel design on a garment card (its print option first), or the item's own designs. */
function catalogArtFor(key) {
    var list = catalogDesignList();
    if (gridState[key]) {
        var cur = gridState[key].tierKey;
        var app = list.filter(function (d) { return d.tier; });
        return app.filter(function (d) { return d.tier + '-' + d.loc === cur; }).concat(app.filter(function (d) { return d.tier + '-' + d.loc !== cur; }));
    }
    var hs = hardgoodState[key];
    if (!hs || !hs.rec) return [];
    var core = styleCore(hs.rec.baseSKU);
    return list.filter(function (d) { return d.styles && d.styles.some(function (s) { return s.toUpperCase() === core; }); });
}
/** Picture for a design in the list and preview: the catalog's own, or the Art Library's. */
/* Which picture of the art goes with the order confirmation email (NexcomOrders.gs
 * attaches it): an approved request's proof, an Art Library file (a low-res copy),
 * or a catalog design's pictures. The server checks each one before attaching it. */
function artFileRef(a) {
    if (!a) return null;
    if (a.requestId) return { kind: 'request', id: a.requestId, sketch: a.sketch || 0 };
    if (a.source === 'catalog') return { kind: 'catalog', paths: (a.img || []).slice(0, 3) };
    if (a.thumbId) return { kind: 'library', id: a.thumbId };
    return null;
}
function artThumb(a) { return !a ? '' : (a.th || (a.img && a.img[0]) || thumbFor(a.thumbId)); }
function artThumbStyle(a) {
    var t = artThumb(a);
    return t ? 'background:#fff url(\'' + t + '\') center/contain no-repeat;' : 'background:#888;';
}
/** The catalog's print option for an apparel design, as the card's tier key ("1-2-2"), if the card has it. */
function catalogTierKey(garmentType, art) {
    if (!art || !art.tier || !gridGroups[garmentType]) return '';
    var k = art.tier + '-' + art.loc;
    return gridGroups[garmentType].tiers[k] ? k : '';
}

/** New art arrived: redo the list under whichever Artwork box is open, and re-check typed art #s. */
function refreshOpenArtLists() {
    var $f = $('.art-input:focus');
    if ($f.length) $f.trigger('input');
    $('.art-input.invalid').each(function () {
        var typed = $.trim($(this).val()).toLowerCase(), key = this.id.replace(/^artInput-/, '');
        var hit = artIndex.filter(function (a) { return a.id.toLowerCase() === typed || (a.id + ' — ' + a.label).toLowerCase() === typed; })[0];
        if (hit) { $(this).removeClass('invalid'); $('#artError-' + key).hide(); selectArt(key, hit); }
    });
}

// Small pictures, fetched in batches as they're needed (same as Browse art on the request form).
var thumbCache = {}, thumbWanted = [], thumbTimer = null, thumbPending = {};
function thumbFor(id) {
    if (!id) return '';
    if (thumbCache[id] !== undefined) return thumbCache[id];
    if (!thumbPending[id]) { thumbPending[id] = true; thumbWanted.push(id); clearTimeout(thumbTimer); thumbTimer = setTimeout(fetchThumbs, 80); }
    return '';
}
function fetchThumbs() {
    var auth = {};
    try { auth = JSON.parse(sessionStorage.getItem('salesPortalAuth')) || {}; } catch (e) {}
    while (thumbWanted.length) {
        (function (ids) {
            fetch(CFG.orderSubmissionUrl, { method: 'POST', body: JSON.stringify({ action: 'artLibraryThumbs', ids: ids, email: auth.email, token: auth.token || '' }) })
                .then(function (r) { return r.json(); })
                .then(function (r) {
                    var got = (r && r.thumbs) || {};
                    ids.forEach(function (id) { if (id in got) thumbCache[id] = got[id] || ''; delete thumbPending[id]; });
                    paintThumbs();
                })
                .catch(function () { ids.forEach(function (id) { delete thumbPending[id]; }); });
        })(thumbWanted.splice(0, 20));
    }
}
function thumbStyle(id, fallbackBg) {
    var t = thumbFor(id);
    return t ? 'background:#fff url(\'' + t + '\') center/contain no-repeat;' : 'background:' + (fallbackBg || '#888') + ';';
}
function paintThumbs() {
    $('[data-thumb]').each(function () {
        var t = thumbCache[$(this).attr('data-thumb')];
        if (t) $(this).css({ background: '#fff url(\'' + t + '\') center/contain no-repeat' }).text('');
    });
}

function buildArtIndex(rows) {
    var out = [];
    for (var i = 1; i < rows.length; i++) {
        var c = rows[i];
        if (!c || !c[0]) continue;
        out.push({ id: c[0], label: c[1] || '', thumbUrl: c[2] || '', keywords: (c[3] || '').toLowerCase() });
    }
    return out;
}

// ---------------------------------------------------------
// Catalog rendering
// ---------------------------------------------------------
function renderCatalog() {
    ensureMoqStyles();
    var tabs = ['APPAREL'].concat(categories);
    var tabHtml = tabs.map(function (t, i) {
        return '<button class="cat-tab' + (i === 0 ? ' active' : '') + '" data-cat="' + t + '" onclick="selectCategory(\'' + t + '\')">' + categoryLabel(t) + '</button>';
    }).join('');
    $('#catTabs').html(tabHtml);
    selectCategory('APPAREL');
    buildRinIndex();
    ensureRinFinder();
}

function categoryLabel(cat) {
    var labels = { APPAREL: 'Apparel', CAPS: 'Caps', PLUSH: 'Plush', LANYARDS: 'Lanyards', 'ID HOLDERS': 'ID Holders', DECALS: 'Decals', MAGNETS: 'Magnets', STICKERS: 'Stickers', 'WINDOW CLINGS': 'Window Clings', 'SACK / TOTE': 'Sack / Tote', 'KEY CHAINS': 'Key Chains', 'PLAYING CARDS': 'Playing Cards', CUBE: 'Cube', ORNAMENTS: 'Ornaments', GLASSWARE: 'Glassware' };
    return labels[cat] || cat;
}

// Card key for a hardgood: letters and digits only, so it is safe in element ids and
// selectors ("SACK / TOTE" → "SACK_TOTE-0"; spaces/slashes used to break the art picker).
function hgKey(cat, idx) { return String(cat).replace(/[^A-Za-z0-9]+/g, '_') + '-' + idx; }

function selectCategory(cat) {
    $('.cat-tab').removeClass('active');
    $('.cat-tab[data-cat="' + cat + '"]').addClass('active');
    var html = '';
    if (cat === 'APPAREL') {
        Object.keys(gridGroups).forEach(function (garmentType) {
            html += renderGridCard(garmentType, gridGroups[garmentType]);
        });
    } else {
        hardgoods.filter(function (h) { return h.category === cat; }).forEach(function (h, idx) {
            html += renderHardgoodCard(h, hgKey(cat, idx));
        });
    }
    $('#catalog').html(html || '<p style="text-align:center;color:#888;">No products in this category yet.</p>');
    // Wire up interactive bits after DOM insert
    Object.keys(gridGroups).forEach(function (g) { if (cat === 'APPAREL') initGridCard(g); });
    if (cat !== 'APPAREL') {
        hardgoods.filter(function (h) { return h.category === cat; }).forEach(function (h, idx) { initHardgoodCard(h, hgKey(cat, idx)); });
    }
}

// ---- Grid tee card (tier pills + swatches + art combo + size grid) ----
function renderGridCard(garmentType, group) {
    var tierKeys = Object.keys(group.tiers);
    var pills = tierKeys.map(function (k, i) {
        var t = group.tiers[k];
        return '<div class="tier-btn' + (i === 0 ? ' active' : '') + '" data-key="' + k + '" onclick="selectTier(\'' + garmentType + '\',\'' + k + '\')">' +
            t.colorRange + ' Color, ' + t.locCount + ' Loc<span class="tier-price" id="tp-' + garmentType + '-' + k + '">' + priceLabel(t) + '</span>' + moqPillHtml(t.baseSKU) + '</div>';
    }).join('');

    var sizeInputs = SIZE_ORDER.map(function (sz) {
        return '<div class="size-item"><div class="size-label">' + sz + '</div><input type="number" min="0" value="0" class="size-qty-input" id="qty-' + garmentType + '-' + sz + '"></div>';
    }).join('');

    return '<div class="sku-card" data-garment="' + garmentType + '">' +
        '<div class="product-name">' + group.label + '</div>' +
        '<div class="product-desc">' + CFG.customerLabel + ' Custom Print</div>' +
        '<div class="rin-line" id="rinLine-' + garmentType + '"></div>' +
        '<div class="section-label">Print Complexity / Locations<span class="selected-value" id="tierLabel-' + garmentType + '"></span></div>' +
        '<div class="tier-row" id="tierRow-' + garmentType + '">' + pills + '</div>' +
        '<div class="section-label">Garment Color<span class="selected-value" id="colorLabel-' + garmentType + '">Select a color</span></div>' +
        '<div class="swatch-grid" id="swatchGrid-' + garmentType + '"></div>' +
        '<div class="section-label">Artwork<span class="selected-value" id="artLabel-' + garmentType + '">Select a design</span></div>' +
        '<div class="art-picker-layout">' +
        '  <div class="art-combo"><input type="text" class="art-input" id="artInput-' + garmentType + '" placeholder="Type a design name or art #…" autocomplete="off"><span class="art-combo-icon">🔍</span><div class="art-dropdown" id="artDropdown-' + garmentType + '"></div><div class="art-error" id="artError-' + garmentType + '">That doesn\'t match an approved design.</div></div>' +
        '  <div class="art-preview" id="artPreview-' + garmentType + '"><div class="art-preview-thumb" id="artPreviewThumb-' + garmentType + '">🖼️</div><div style="min-width:0;"><div class="art-preview-empty" id="artPreviewEmpty-' + garmentType + '">No design previewed yet</div><div id="artPreviewText-' + garmentType + '" style="display:none;"><div class="art-preview-id" id="artPreviewId-' + garmentType + '"></div><div class="art-preview-desc" id="artPreviewDesc-' + garmentType + '"></div><div class="art-preview-status" id="artPreviewStatus-' + garmentType + '"></div></div></div></div>' +
        '</div>' +
        '<div class="section-label" style="margin-top:14px;">Quantities</div>' +
        '<div class="price-line-wrap" id="priceLine-' + garmentType + '"></div>' +
        '<div class="moq-line" id="moqLine-' + garmentType + '"></div>' +
        '<div class="size-grid">' + sizeInputs + '</div>' +
        '<div class="size-rins" id="sizeRins-' + garmentType + '"></div>' +
        '<button class="add-btn" onclick="addGridToCart(\'' + garmentType + '\')">Add to Cart</button>' +
        '</div>';
}

function priceLabel(tierRec) {
    var p = costFor(tierRec.baseSKU, 'S', tierRec.skus.S, tierRec.prices.S);
    return p ? ('$' + p.toFixed(2) + ' ea') : 'TBD';
}

var gridState = {}; // garmentType -> { tierKey, color, art }

function initGridCard(garmentType) {
    var group = gridGroups[garmentType];
    var tierKeys = Object.keys(group.tiers);
    gridState[garmentType] = { tierKey: tierKeys[0], color: null, art: null };
    renderSwatchesFor(garmentType);
    initArtComboFor(garmentType);
    updateTierLabel(garmentType);
}

function selectTier(garmentType, key) {
    var art = gridState[garmentType].art;
    if (art && art.source === 'catalog' && art.tier + '-' + art.loc !== key) {
        clearArt(garmentType, 'Catalog design ' + art.id + ' prints as ' + art.tier + ' Color, ' + art.loc + ' Loc, so it was taken off. Pick a design for this print option.');
    }
    gridState[garmentType].tierKey = key;
    $('#tierRow-' + garmentType + ' .tier-btn').removeClass('active');
    $('#tierRow-' + garmentType + ' .tier-btn[data-key="' + key + '"]').addClass('active');
    updateTierLabel(garmentType);
}
function updateTierLabel(garmentType) {
    var t = gridGroups[garmentType].tiers[gridState[garmentType].tierKey];
    $('#tierLabel-' + garmentType).text(t.colorRange + ' Color, ' + t.locCount + ' Loc');
    $('#moqLine-' + garmentType).html(moqLineHtml(t.baseSKU));
    $('#priceLine-' + garmentType).html(priceLineHtml(t.baseSKU, 'S', t.skus.S, t.prices.S));
    updateGridRins(garmentType);
}

function renderSwatchesFor(garmentType) {
    var list = (colorData[garmentType] && colorData[garmentType].colors) || [];
    var html = list.map(function (c) {
        return '<div class="swatch" data-name="' + c.name + '" onclick="selectColor(\'' + garmentType + '\',\'' + c.name.replace(/'/g, "\\'") + '\')">' +
            '<div class="swatch-chip" style="background:' + c.hex + '"></div><div class="swatch-name">' + c.name + '</div></div>';
    }).join('');
    $('#swatchGrid-' + garmentType).html(html || '<p style="font-size:12px;color:#999;">No color list loaded for this garment yet.</p>');
}
function selectColor(garmentType, name) {
    gridState[garmentType].color = name;
    $('#swatchGrid-' + garmentType + ' .swatch').removeClass('selected');
    $('#swatchGrid-' + garmentType + ' .swatch[data-name="' + name + '"]').addClass('selected');
    $('#colorLabel-' + garmentType).text(name);
}

// ---- Reusable art combobox (keyed per garmentType/hardgood id) ----
var artComboState = {};
function initArtComboFor(key) {
    artComboState[key] = { filtered: [], highlight: -1, confirmed: null };
    var input = $('#artInput-' + key);
    input.on('input', function () {
        artComboState[key].confirmed = null;
        if (gridState[key]) gridState[key].art = null;
        if (hardgoodState[key]) hardgoodState[key].art = null;
        input.removeClass('confirmed invalid');
        $('#artError-' + key).hide();
        var q = input.val().trim().toLowerCase().replace(/['’]/g, '');
        if (!q) { showCatalogList(key); showArtPreview(key, null, false); return; }
        var words = q.split(/\s+/);
        var hit = function (a) {
            var hay = (a.id.toLowerCase() + ' ' + a.label.toLowerCase() + ' ' + a.keywords).replace(/['’]/g, '');
            return words.every(function (w) { return hay.indexOf(w) !== -1; });
        };
        var matches = catalogArtFor(key).filter(hit).slice(0, 80).concat(artIndex.filter(hit).slice(0, 60));
        artComboState[key].filtered = matches;
        artComboState[key].highlight = matches.length ? 0 : -1;
        renderArtDropdown(key);
        showArtPreview(key, matches[0] || null, false);
    });
    input.on('keydown', function (e) {
        var st = artComboState[key];
        if ($('#artDropdown-' + key).css('display') !== 'block') return;
        if (e.key === 'ArrowDown') { e.preventDefault(); st.highlight = Math.min(st.highlight + 1, st.filtered.length - 1); renderArtDropdown(key); showArtPreview(key, st.filtered[st.highlight], false); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); st.highlight = Math.max(st.highlight - 1, 0); renderArtDropdown(key); showArtPreview(key, st.filtered[st.highlight], false); }
        else if (e.key === 'Enter') { e.preventDefault(); if (st.filtered[st.highlight]) selectArt(key, st.filtered[st.highlight]); }
        else if (e.key === 'Escape') { $('#artDropdown-' + key).hide(); }
    });
    input.on('blur', function () {
        setTimeout(function () {
            if (document.activeElement === input[0]) return;   // clicked back in and typing again
            $('#artDropdown-' + key).hide();
            if (artComboState[key].confirmed) return;
            var typed = input.val().trim().toLowerCase();
            if (!typed) return;
            // Typing an art # exactly (or the full "ID — Label" text) counts as picking it
            var exact = catalogArtFor(key).concat(artIndex).filter(function (a) {
                return a.id.toLowerCase() === typed || (a.id + ' — ' + a.label).toLowerCase() === typed || (a.erpId && a.erpId.toLowerCase() === typed);
            });
            if (exact.length) { selectArt(key, exact[0]); return; }   // approved requests are listed first
            input.addClass('invalid');
            $('#artError-' + key).text(libLoadState === 'loading' || artLoadState === 'loading'
                ? 'Checking… the art list is still loading.' : 'That doesn\'t match an approved design.').show();
        }, 150);
    });

    // Picking from the list: mousedown (not click) with preventDefault, so the
    // input never blurs mid-click, and hovering only moves the highlight
    // instead of redrawing the list out from under the mouse.
    var dd = $('#artDropdown-' + key);
    dd.on('mousedown', '.art-option', function (e) {
        e.preventDefault();
        var art = artComboState[key].filtered[parseInt($(this).attr('data-i'), 10)];
        if (art) selectArt(key, art);
    });
    dd.on('mouseenter', '.art-option', function () {
        var i = parseInt($(this).attr('data-i'), 10);
        artComboState[key].highlight = i;
        dd.find('.art-option').removeClass('highlighted');
        $(this).addClass('highlighted');
        showArtPreview(key, artComboState[key].filtered[i], false);
    });

    // Catalog designs: clicking into an empty box lists this item's designs,
    // and a button above the box says how many there are.
    var n = catalogArtFor(key).length;
    if (n) {
        ensureCatalogStyles();
        input.attr('placeholder', 'Click to see catalog designs, or type an art #…');
        input.on('focus click', function () { if (!input.val().trim()) { showCatalogList(key); } });
        input.closest('.art-picker-layout').before('<button type="button" class="cat-browse" onclick="browseCatalog(\'' + key + '\')">📖 Catalog designs for this item (' + n + ')</button>');
    }
}
/** Open the list of this item's catalog designs under its Artwork box. */
function showCatalogList(key) {
    var list = catalogArtFor(key);
    if (!list.length) { $('#artDropdown-' + key).hide(); return; }
    artComboState[key].filtered = list;
    artComboState[key].highlight = -1;
    renderArtDropdown(key);
}
function browseCatalog(key) {
    var input = $('#artInput-' + key);
    if (artComboState[key].confirmed) { input.val('').removeClass('confirmed'); }
    input.trigger('focus');
    showCatalogList(key);
}
function ensureCatalogStyles() {
    if (document.getElementById('catalogArtStyles')) return;
    $('<style id="catalogArtStyles">').text(
        '.cat-browse { display: inline-block; margin: 0 0 8px; padding: 5px 12px; border: 1px solid #d9c8ea; background: #faf7fd; color: #4a2e6b; border-radius: 14px; font-size: 13px; font-weight: 700; cursor: pointer; }' +
        '.cat-browse:hover { background: #f1eaf7; border-color: #764ba2; }' +
        '.art-group.cat { background: #f1eaf7; color: #4a2e6b; }' +
        '.art-tag.cat { background: #e8f5e9; color: #2e7d32; }' +
        '.art-option-thumb.cat { width: 56px; height: 56px; flex: 0 0 56px; }' +
        '#artZoom .az-img.multi { flex-wrap: wrap; gap: 10px; padding: 10px; overflow-y: auto; }' +
        '#artZoom .az-img.multi img { max-height: calc(92vh - 140px); max-width: calc(50% - 10px); }' +
        '@media (max-width: 600px) { #artZoom .az-img.multi img { max-width: 100%; } }'
    ).appendTo('head');
}
function renderArtDropdown(key) {
    var st = artComboState[key];
    var dd = $('#artDropdown-' + key);
    if (!st.filtered.length) {
        var msg = artLoadState === 'loading' ? 'Loading approved art…' :
                  artLoadState === 'failed' ? 'Couldn’t load the art list. Refresh the page to try again.' :
                  libLoadState === 'loading' ? 'No approved art request matches that. Still loading the Art Library…' : 'No approved designs match that.';
        dd.html('<div class="art-empty">' + msg + '</div>').show(); return;
    }
    var esc = function (t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
    var lastSource = null;
    var html = st.filtered.map(function (a, i) {
        var head = '';
        if (a.source && a.source !== lastSource) {
            head = '<div class="art-group' + (a.source === 'catalog' ? ' cat' : '') + '">' +
                (a.source === 'catalog' ? 'Catalog designs' + (gridState[key] ? ' (any garment)' : ' for this item') :
                 a.source === 'request' ? 'Approved art requests' : 'Art Library: proven designs') + '</div>';
            lastSource = a.source;
        }
        var t = artThumb(a), isCat = a.source === 'catalog';
        return head + '<div class="art-option' + (i === st.highlight ? ' highlighted' : '') + '" data-i="' + i + '">' +
            '<div class="art-option-thumb' + (isCat ? ' cat' : '') + '"' + (isCat ? '' : ' data-thumb="' + esc(a.thumbId || '') + '"') + ' style="' + artThumbStyle(a) + '">' + (t ? '' : '🖼️') + '</div>' +
            '<div class="art-option-text"><div class="art-id">' + esc(a.id) + '</div><div class="art-desc">' + esc(a.label) + '</div>' +
            (a.tag ? '<div class="art-tag' + (a.source === 'request' ? ' req' : isCat ? ' cat' : '') + '">' + esc(a.tag) + '</div>' : '') + '</div></div>';
    }).join('');
    if (libLoadState === 'loading') html += '<div class="art-empty" style="font-size:12px;">Still loading the Art Library… more designs will appear in a moment.</div>';
    dd.html(html).show();
}
function artHover(key, i) { artComboState[key].highlight = i; renderArtDropdown(key); showArtPreview(key, artComboState[key].filtered[i], false); }
function artPick(key, i) { selectArt(key, artComboState[key].filtered[i]); }
function showArtPreview(key, art, locked) {
    var panel = $('#artPreview-' + key), thumb = $('#artPreviewThumb-' + key), empty = $('#artPreviewEmpty-' + key), text = $('#artPreviewText-' + key), status = $('#artPreviewStatus-' + key);
    if (!art) { panel.removeClass('locked zoomable').removeData('art').removeAttr('title'); thumb.css('background', '#ddd').text('🖼️'); empty.show(); text.hide(); status.text(''); return; }
    panel.data('art', art).addClass('zoomable').attr('title', 'Click to see this design larger');
    empty.hide(); text.show();
    var t = artThumb(art);
    thumb.attr('data-thumb', art.source === 'catalog' ? '' : (art.thumbId || ''));
    if (t) thumb.css({ background: '#fff url(\'' + t + '\') center/contain no-repeat' }).text('');
    else thumb.css('background', '#607D8B').text('🖼️');
    $('#artPreviewId-' + key).text(art.id);
    $('#artPreviewDesc-' + key).text(art.label);
    panel.toggleClass('locked', locked);
    status.text((locked ? 'Selected' : 'Previewing') + (art.source === 'catalog' ? ' · catalog design' : ''));
}
// ---------------------------------------------------------
// Larger view of a design: click the preview box under the Artwork search.
// Shows the small picture right away, then swaps in a bigger one.
// ---------------------------------------------------------
var artZoomCache = {}, artZoomId = null;
function ensureArtZoom() {
    if ($('#artZoom').length) return;
    $('head').append('<style>' +
        '.art-preview.zoomable { cursor: zoom-in; position: relative; }' +
        '.art-preview.zoomable:hover { border-color: #764ba2; }' +
        '.art-preview.zoomable::after { content: "🔍"; position: absolute; right: 6px; bottom: 5px; font-size: 11px; opacity: .7; }' +
        '#artZoom { position: fixed; inset: 0; background: rgba(20,20,30,.72); z-index: 3000; display: none; align-items: center; justify-content: center; padding: 20px; }' +
        '#artZoom.open { display: flex; }' +
        '#artZoom .az-box { background: #fff; border-radius: 12px; width: 100%; max-width: 820px; max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,.35); }' +
        '#artZoom .az-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid #eee; }' +
        '#artZoom .az-title { font-weight: 700; font-size: 15px; } #artZoom .az-sub { font-size: 12px; color: #666; }' +
        '#artZoom .az-close { border: none; background: none; font-size: 20px; cursor: pointer; color: #777; line-height: 1; }' +
        '#artZoom .az-img { flex: 1; min-height: 240px; background: #f4f4f4; display: flex; align-items: center; justify-content: center; }' +
        '#artZoom .az-img img { max-width: 100%; max-height: calc(92vh - 110px); object-fit: contain; display: block; }' +
        '#artZoom .az-img img.lowres { width: 320px; max-width: 80%; image-rendering: auto; filter: blur(.3px); opacity: .85; }' +
        '#artZoom .az-note { padding: 8px 16px; font-size: 12px; color: #777; border-top: 1px solid #eee; min-height: 32px; }' +
        '</style>');
    $('body').append('<div id="artZoom" role="dialog" aria-modal="true"><div class="az-box">' +
        '<div class="az-head"><div><div class="az-title" id="azTitle"></div><div class="az-sub" id="azSub"></div></div>' +
        '<button type="button" class="az-close" aria-label="Close">✕</button></div>' +
        '<div class="az-img" id="azImg"></div><div class="az-note" id="azNote"></div></div></div>');
    $('#artZoom').on('click', function (e) { if (e.target === this || $(e.target).closest('.az-close').length) closeArtZoom(); });
    $(document).on('keydown', function (e) { if (e.key === 'Escape') closeArtZoom(); });
}
function closeArtZoom() { $('#artZoom').removeClass('open'); artZoomId = null; }
function openArtZoom(art) {
    ensureArtZoom();
    var esc = function (t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
    $('#azTitle').text(art.id);
    $('#azSub').text([art.label, art.tag].filter(Boolean).join(' · '));
    if (art.source === 'catalog') {   // the catalog's own pictures: the design, then the catalog's photo of it
        ensureCatalogStyles();
        $('#azImg').toggleClass('multi', art.img.length > 1).html(art.img.map(function (u) { return '<img src="' + esc(u) + '" alt="' + esc(art.id) + '">'; }).join(''));
        $('#azNote').text('From the NEXCOM catalog.');
        $('#artZoom').addClass('open'); artZoomId = null;
        return;
    }
    $('#azImg').removeClass('multi');
    var small = thumbFor(art.thumbId);
    $('#azImg').html(small ? '<img class="lowres" src="' + esc(small) + '" alt="">' : '<span style="font-size:48px;color:#bbb;">🖼️</span>');
    $('#artZoom').addClass('open');
    artZoomId = art.thumbId || '';
    if (!art.thumbId || !CFG.orderSubmissionUrl) { $('#azNote').text(small ? '' : 'No picture is available for this design.'); return; }
    var show = function (r) {
        if (artZoomId !== art.thumbId) return;   // closed, or switched to another design
        if (r && r.url) { $('#azImg').html('<img src="' + esc(r.url) + '" alt="' + esc(art.id) + '">'); $('#azNote').text(''); }
        else $('#azNote').text(small ? 'A larger picture isn’t available for this design, so this is the small one.' : 'No picture is available for this design.');
    };
    if (artZoomCache[art.thumbId]) return show(artZoomCache[art.thumbId]);
    $('#azNote').text('Loading a larger picture…');
    var auth = {};
    try { auth = JSON.parse(sessionStorage.getItem('salesPortalAuth')) || {}; } catch (e) {}
    fetch(CFG.orderSubmissionUrl, { method: 'POST', body: JSON.stringify({ action: 'artLibraryPreview', id: art.thumbId, email: auth.email, token: auth.token || '' }) })
        .then(function (r) { return r.json(); })
        .then(function (r) { if (r && r.success && r.url) artZoomCache[art.thumbId] = r; show(r); })
        .catch(function () { show(null); });
}
$(document).on('click', '.art-preview.zoomable', function () { var art = $(this).data('art'); if (art) openArtZoom(art); });

function selectArt(key, art) {
    artComboState[key].confirmed = art;
    if (gridState[key]) gridState[key].art = art;
    if (hardgoodState[key]) hardgoodState[key].art = art;
    var input = $('#artInput-' + key);
    input.val(art.id + ' — ' + art.label).addClass('confirmed').removeClass('invalid');
    $('#artError-' + key).hide();
    $('#artLabel-' + key).text(art.id + ' — ' + art.label);
    $('#artDropdown-' + key).hide();
    showArtPreview(key, art, true);
    // A catalog apparel design is printed a set way: switch the card to that print option.
    if (gridState[key] && art.source === 'catalog') {
        var tk = catalogTierKey(key, art);
        if (tk && tk !== gridState[key].tierKey) {
            selectTier(key, tk);
            var t = gridGroups[key].tiers[tk];
            $('#artPreviewStatus-' + key).text('Selected · print option set to ' + t.colorRange + ' Color, ' + t.locCount + ' Loc to match');
        }
    }
}
/** Empty the Artwork box (after a print option that doesn't fit the chosen catalog design). */
function clearArt(key, message) {
    artComboState[key].confirmed = null;
    if (gridState[key]) gridState[key].art = null;
    if (hardgoodState[key]) hardgoodState[key].art = null;
    $('#artInput-' + key).val('').removeClass('confirmed invalid');
    $('#artLabel-' + key).text('Select a design');
    showArtPreview(key, null, false);
    if (message) $('#artError-' + key).text(message).show();
}

// ---------------------------------------------------------
// RINs on the cards, and "Find an item by RIN or SKU" under the rep details
// ---------------------------------------------------------
function rinEsc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function parentRinFor(style) {
    var data = window.RIN_DATA || {}, d = data[style];
    return d && d.p ? String(d.p) : '';
}
/** One line under the product name: parent RIN, or the RIN for a one-size item. */
function rinLineHtml(style, sizes) {
    var parent = parentRinFor(style);
    var one = sizes.length === 1 ? rinFor(style, sizes[0].size, sizes[0].sku) : '';
    var sku = sizes.length === 1 ? sizes[0].sku : style;
    if (!parent && !one) return '<div class="rin-line"><span class="rin-none">RIN not assigned yet</span> · SKU <b>' + rinEsc(sku) + '</b></div>';
    return '<div class="rin-line">' + (one ? 'RIN <b>' + rinEsc(one) + '</b>' : 'Parent RIN <b>' + rinEsc(parent) + '</b>') +
        ' · SKU <b>' + rinEsc(sku) + '</b></div>';
}
/** Apparel: the RIN under each size box follows the selected print tier. */
function updateGridRins(garmentType) {
    var st = gridState[garmentType], tier = st && gridGroups[garmentType].tiers[st.tierKey];
    if (!tier) return;
    var chips = [];
    SIZE_ORDER.forEach(function (sz) {
        var rin = tier.skus[sz] ? rinFor(tier.baseSKU, sz, tier.skus[sz]) : '';
        if (rin) chips.push('<span class="sr-chip" title="SKU ' + rinEsc(tier.skus[sz]) + '"><span class="sr-size">' + sz + '</span>' + rinEsc(rin) + '</span>');
    });
    var any = chips.length > 0;
    $('#sizeRins-' + garmentType).html(any ? '<div class="sr-label">RIN by size</div><div class="sr-chips">' + chips.join('') + '</div>' : '');
    var parent = parentRinFor(tier.baseSKU);
    $('#rinLine-' + garmentType).html(parent || any
        ? 'Parent RIN <b>' + rinEsc(parent || '—') + '</b> · Style <b>' + rinEsc(tier.baseSKU) + '</b>' + ''
        : '<span class="rin-none">RIN not assigned yet</span> · Style <b>' + rinEsc(tier.baseSKU) + '</b>');
}

var rinIndex = [];
function buildRinIndex() {
    // One entry per size RIN, plus one per parent RIN (the whole item, every size).
    // `text` is what a name search matches.
    rinIndex = [];
    Object.keys(gridGroups).forEach(function (g) {
        var group = gridGroups[g];
        Object.keys(group.tiers).forEach(function (k) {
            var t = group.tiers[k];
            var label = group.label + ', ' + t.colorRange + ' Color ' + t.locCount + ' Loc';
            var text = (label + ' ' + garmentWords(g) + ' ' + t.baseSKU + ' ' + (t.description || '') + ' apparel').toLowerCase();
            rinIndex.push({ kind: 'grid', cat: 'APPAREL', garmentType: g, tierKey: k, size: '', sku: t.baseSKU,
                            rin: parentRinFor(t.baseSKU), parent: true, label: label, sizeLabel: 'all sizes', text: text });
            SIZE_ORDER.forEach(function (sz) {
                if (!t.skus[sz]) return;
                rinIndex.push({ kind: 'grid', cat: 'APPAREL', garmentType: g, tierKey: k, size: sz, sku: t.skus[sz],
                                rin: rinFor(t.baseSKU, sz, t.skus[sz]), label: label, sizeLabel: sz, text: text });
            });
        });
    });
    var byCat = {};
    hardgoods.forEach(function (h) {
        var idx = byCat[h.category] = (byCat[h.category] === undefined ? 0 : byCat[h.category] + 1);
        var sku = h.skus.OS || h.baseSKU, label = h.description || h.baseSKU;
        var text = (label + ' ' + h.baseSKU + ' ' + categoryLabel(h.category) + ' ' + (h.keywords || '')).toLowerCase();
        var parent = parentRinFor(h.baseSKU), rin = rinFor(h.baseSKU, 'OS', sku);
        rinIndex.push({ kind: 'hg', cat: h.category, key: hgKey(h.category, idx), size: 'OS', sku: sku,
                        rin: rin, label: label, sizeLabel: '', text: text, parentRin: parent });
    });
}

function ensureRinFinder() {
    if (!$('#rinFind').length) {
        $('head').append('<style>' +
            '.rin-line { font-size: 13.5px; color: #555; margin: -8px 0 10px; line-height: 1.5; } .rin-line b { font-family: Menlo, Consolas, monospace; font-weight: 700; color: #222; font-size: 14px; }' +
            '.size-rins { margin-top: 10px; } .sr-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; color: #666; margin-bottom: 6px; }' +
            '.sr-chips { display: flex; flex-wrap: wrap; gap: 6px; }' +
            '.sr-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px 4px 4px; border: 1px solid #e3d9ee; background: #faf7fd; border-radius: 14px; font-family: Menlo, Consolas, monospace; font-size: 14px; font-weight: 600; color: #222; }' +
            '.sr-size { font-family: Arial, sans-serif; font-size: 11px; font-weight: 700; color: #fff; background: #764ba2; border-radius: 10px; padding: 2px 7px; min-width: 14px; text-align: center; }' +
            '.rin-none { color: #999; font-style: italic; }' +
            
            '.rin-find { background: white; margin: -6px 30px 20px; padding: 14px 20px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.08); }' +
            '.rin-find label { display: block; font-size: 12px; font-weight: 700; color: #555; margin-bottom: 6px; }' +
            '.rf-wrap { position: relative; max-width: 560px; }' +
            '#rinFind { width: 100%; box-sizing: border-box; padding: 9px 12px; border: 2px solid #ddd; border-radius: 6px; font-size: 14px; }' +
            '#rinFind:focus { outline: none; border-color: #764ba2; }' +
            '.rf-list { position: absolute; top: calc(100% + 4px); left: 0; right: 0; background: white; border: 1px solid #ddd; border-radius: 6px; box-shadow: 0 4px 12px rgba(0,0,0,.15); z-index: 50; display: none; max-height: 320px; overflow-y: auto; }' +
            '.rf-opt { padding: 8px 10px; cursor: pointer; border-bottom: 1px solid #f2f2f2; font-size: 13px; }' +
            '.rf-opt:hover, .rf-opt.hl { background: #f1eaf7; }' +
            '.rf-opt .rf-rin { font-family: Menlo, Consolas, monospace; font-weight: 700; color: #222; }' +
            '.rf-opt .rf-sub { font-size: 11.5px; color: #777; }' +
            '.rf-empty { padding: 9px 10px; font-size: 12.5px; color: #888; font-style: italic; }' +
            '.rf-hint { font-size: 11.5px; color: #888; margin-top: 6px; }' +
            '.rin-flash { animation: rinFlash 1.6s ease-out; } @keyframes rinFlash { 0%,40% { box-shadow: 0 0 0 3px #764ba2; } 100% { box-shadow: 0 0 0 0 transparent; } }' +
            '@media (max-width: 480px) { .rin-find { margin-left: 14px; margin-right: 14px; } .sr-chip { font-size: 13px; } }' +
            '</style>');
        $('.rep-info-bar').after('<div class="rin-find"><label for="rinFind">Find an item by RIN, parent RIN, SKU or name</label>' +
            '<div class="rf-wrap"><input type="text" id="rinFind" autocomplete="off" inputmode="search" placeholder="e.g. 20439571, LNPHDY1-2-2 or hoodie"><div class="rf-list" id="rinFindList"></div></div>' +
            '<div class="rf-hint" id="rinFindHint"></div></div>');
        var st = { list: [], hl: -1 };
        var $in = $('#rinFind'), $dd = $('#rinFindList');
        var show = function () {
            if (!st.list.length) { $dd.html('<div class="rf-empty">No item matches that RIN, SKU or name.</div>').show(); return; }
            $dd.html(st.list.map(function (e, i) {
                var head = e.rin ? (e.parent ? 'Parent RIN ' : '') + e.rin : e.sku;
                var sub = [];
                if (e.rin) sub.push((e.parent ? 'Style ' : 'SKU ') + e.sku);
                else sub.push('No RIN yet');
                if (e.parentRin && e.parentRin !== e.rin) sub.push('Parent RIN ' + e.parentRin);
                sub.push(categoryLabel(e.cat));
                return '<div class="rf-opt' + (i === st.hl ? ' hl' : '') + '" data-i="' + i + '"><span class="rf-rin">' + rinEsc(head) + '</span> ' +
                    rinEsc(e.label) + (e.sizeLabel ? ' · <b>' + rinEsc(e.sizeLabel) + '</b>' : '') +
                    '<div class="rf-sub">' + rinEsc(sub.join(' · ')) + '</div></div>';
            }).join('')).show();
        };
        $in.on('input', function () {
            var q = $.trim($in.val()).toUpperCase().replace(/^(PARENT\s*)?RIN\s*/, '');
            if (q.length < 2) { $dd.hide(); return; }
            var digits = /^\d+$/.test(q);
            var words = q.toLowerCase().replace(/['\u2019]/g, '').split(/\s+/).filter(Boolean);
            st.list = rinIndex.filter(function (e) {
                if (digits) return (e.rin && e.rin.indexOf(q) !== -1) || (e.parentRin && e.parentRin.indexOf(q) !== -1) ||
                                   e.sku.toUpperCase().indexOf(q) !== -1;
                if (e.sku.toUpperCase().indexOf(q) !== -1) return true;
                // Name search: every word must match. Apparel shows once per print option, not per size.
                var hay = e.text.replace(/['\u2019]/g, '');
                return !(e.kind === 'grid' && !e.parent) && words.every(function (w) { return hay.indexOf(w) !== -1; });
            }).sort(function (a, b) {   // exact matches first, then whole items before single sizes
                var ea = a.rin === q || a.parentRin === q || a.sku.toUpperCase() === q, eb = b.rin === q || b.parentRin === q || b.sku.toUpperCase() === q;
                if (ea !== eb) return ea ? -1 : 1;
                return (b.parent ? 1 : 0) - (a.parent ? 1 : 0);
            }).slice(0, 15);
            st.hl = st.list.length ? 0 : -1;
            show();
        });
        $in.on('keydown', function (e) {
            if ($dd.css('display') !== 'block') return;
            if (e.key === 'ArrowDown') { e.preventDefault(); st.hl = Math.min(st.hl + 1, st.list.length - 1); show(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); st.hl = Math.max(st.hl - 1, 0); show(); }
            else if (e.key === 'Enter') { e.preventDefault(); if (st.list[st.hl]) goToRinEntry(st.list[st.hl]); }
            else if (e.key === 'Escape') { $dd.hide(); }
        });
        $in.on('blur', function () { setTimeout(function () { $dd.hide(); }, 150); });
        $dd.on('mousedown', '.rf-opt', function (e) { e.preventDefault(); goToRinEntry(st.list[+$(this).attr('data-i')]); });
    }
    var hasRins = rinIndex.some(function (e) { return e.rin; });
    $('#rinFind').attr('placeholder', hasRins ? 'Type a RIN (e.g. 20421639) or a SKU' : 'Type a SKU (e.g. ' + ((rinIndex[0] || {}).sku || 'LNPTEE1-2-1-S') + ')');
    $('#rinFindHint').text(hasRins ? 'Picks the item, print and size for you. Then choose the color and art, and add it to the cart.'
                                   : 'RINs haven’t been assigned to these items yet, so search by SKU for now.');
}

/** Jump to the item: open its tab, pick the print tier, and put the cursor in its quantity box. */
function goToRinEntry(e) {
    if (!e) return;
    $('#rinFindList').hide();
    $('#rinFind').val((e.rin ? (e.parent ? 'Parent RIN ' : '') + e.rin : e.sku) + ' — ' + e.label + (e.sizeLabel ? ', ' + e.sizeLabel : '')).blur();
    selectCategory(e.cat);
    var $card, $qty;
    if (e.kind === 'grid') {
        selectTier(e.garmentType, e.tierKey);
        $card = $('.sku-card[data-garment="' + e.garmentType + '"]');
        var size = e.size || SIZE_ORDER.filter(function (sz) { return $('#qty-' + e.garmentType + '-' + sz).length; })[0];
        $qty = $('#qty-' + e.garmentType + '-' + size);
    } else {
        $card = $('.sku-card[data-hg="' + e.key + '"]');
        $qty = $('#qty-' + e.key);
    }
    if (!$card.length) return;
    $card[0].scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    $card.removeClass('rin-flash'); void $card[0].offsetWidth; $card.addClass('rin-flash');
    $qty.closest('.size-item').removeClass('rin-flash'); void $card[0].offsetWidth; $qty.closest('.size-item').addClass('rin-flash');
    if (e.kind === 'grid' && e.rin) $card.find('.sr-chip').filter(function () { return $(this).text().indexOf(e.rin) !== -1; }).removeClass('rin-flash').addClass('rin-flash');
    setTimeout(function () { $qty.trigger('focus').trigger('select'); }, 450);
}

// Unit cost for an item and size: the order template's Unit Cost (rin-data.js,
// same as art-request orders), else the price column on the products sheet.
/** NEXCOM retail for an item (rin-data.js, from the MSA). Same for every size; null if none on file. */
function retailFor(style) {
    var d = (window.RIN_DATA || {})[style];
    if (!d) { var data = window.RIN_DATA || {}, k = Object.keys(data).filter(function (x) { return x.toUpperCase() === String(style || '').toUpperCase(); })[0]; d = k && data[k]; }
    var hit = d && d.r ? d.r.filter(function (x) { return x[4] != null && x[4] !== ''; })[0] : null;
    return hit ? Number(hit[4]) : null;
}
/** "Cost $9.04 ea · Retail $18.00" line under an item. */
function priceLineHtml(style, size, sku, sheetPrice) {
    var c = costFor(style, size, sku, sheetPrice), r = retailFor(style);
    if (!c && r == null) return '';
    return '<div class="price-line">' + (c ? 'Cost <b>$' + c.toFixed(2) + '</b> ea' : '') +
        (c && r != null ? ' · ' : '') + (r != null ? 'Retail <b>$' + r.toFixed(2) + '</b>' : '') + '</div>';
}

function costFor(style, size, sku, sheetPrice) {
    var c = rinEntry(style, size, sku);
    if (c && c[2] != null && c[2] !== '') return Number(c[2]) || 0;
    return parseFloat(sheetPrice) || 0;
}

// NEXCOM's RIN for an item and size, from rin-data.js (the order template).
// Blank when the item has no RIN yet (e.g. Local Navy Pride today).
function rinFor(style, size, sku) {
    var hit = rinEntry(style, size, sku);
    return hit ? String(hit[1] || '') : '';
}
/** The template row [size, RIN, unit cost, vendor SKU] for an item and size, or null. */
function rinEntry(style, size, sku) {
    var data = window.RIN_DATA || {}, d = data[style];
    if (!d) { var k = Object.keys(data).filter(function (x) { return x.toUpperCase() === String(style || '').toUpperCase(); })[0]; d = k && data[k]; }
    if (!d && sku) {   // listed under another style name (e.g. the 3.5" magnet: MAG-SM in the catalog, MAG in the RIN data)
        var w = String(sku).toUpperCase();
        var k2 = Object.keys(data).filter(function (x) { return (data[x].r || []).some(function (r) { return String(r[3] || '').toUpperCase() === w; }); })[0];
        d = k2 && data[k2];
    }
    if (!d || !d.r) return null;
    var want = String(sku || '').toUpperCase(), sz = String(size || '').toUpperCase();
    if (sz === '2XL' || sz === 'XX') sz = 'XXL';
    if (sz === 'OS') sz = '';
    var hit = d.r.filter(function (x) { return want && String(x[3] || '').toUpperCase() === want; })[0] ||
              d.r.filter(function (x) { return String(x[0] || '').toUpperCase() === sz; })[0] ||
              (d.r.length === 1 ? d.r[0] : null);
    return hit || null;
}

function addGridToCart(garmentType) {
    var st = gridState[garmentType];
    var tier = gridGroups[garmentType].tiers[st.tierKey];
    if (!st.color) { alert('Please select a garment color.'); return; }
    if (tier.requiresArt !== false && !st.art) { alert('Please select artwork.'); return; }
    // A size with a quantity but no SKU would be left out without a word: stop and say so.
    var noSku = SIZE_ORDER.filter(function (sz) { return (parseInt($('#qty-' + garmentType + '-' + sz).val()) || 0) > 0 && !tier.skus[sz]; });
    if (noSku.length) { alert(noSku.join(', ') + ' isn\u2019t available for this item, so nothing was added. Please remove that quantity, or let the office know.'); return; }
    var addedAny = false;
    SIZE_ORDER.forEach(function (sz) {
        var qty = parseInt($('#qty-' + garmentType + '-' + sz).val()) || 0;
        if (qty > 0 && tier.skus[sz]) {
            cart.push({
                productName: garmentLabel(garmentType) + ' — ' + tier.colorRange + ' Color/' + tier.locCount + ' Loc',
                sku: systemSku(tier.baseSKU, sz, tier.skus[sz]), rin: rinFor(tier.baseSKU, sz, tier.skus[sz]), size: sz, quantity: qty,
                category: 'APPAREL', isCustom: true,
                style: tier.baseSKU, styleDesc: tier.description,
                color: st.color, artId: st.art ? (st.art.erpId || st.art.id) : '', artLabel: st.art ? (st.art.source === 'catalog' ? 'Catalog design: ' : '') + st.art.label : '',
                artRequestId: st.art && st.art.requestId ? st.art.requestId : '',
                artFile: artFileRef(st.art),
                cost: costFor(tier.baseSKU, sz, tier.skus[sz], tier.prices[sz])
            });
            addedAny = true;
            $('#qty-' + garmentType + '-' + sz).val(0);
        }
    });
    if (!addedAny) { alert('Please enter at least one quantity.'); return; }
    updateCartBadge();
    flashAdded(garmentType);
}

// ---- Hardgood card ----
var hardgoodState = {};
// Sitting bears come in several bear colors AND wear a hoodie or jersey in another color.
var SECOND_COLOR = [
    [/^BEAR(6|10HD|12HD)$/, 'PLUSH_BEANBUDDY', 'Hoodie Color', 'hoodie'],
    [/^BEAR(10|12)$/, 'PLUSH_BEANBUDDY', 'Jersey Color', 'jersey']
];
function secondColorFor(rec) {
    var core = styleCore(rec.baseSKU), x = SECOND_COLOR.filter(function (r) { return r[0].test(core); })[0];
    return x && colorData[x[1]] ? { key: x[1], label: x[2], word: x[3] } : null;
}
function swatchesHtml(key, list, fn) {
    return list.map(function (c) {
        return '<div class="swatch" data-name="' + c.name + '" onclick="' + fn + '(\'' + key + '\',\'' + c.name.replace(/'/g, "\\'") + '\')">' +
            '<div class="swatch-chip" style="background:' + c.hex + '"></div><div class="swatch-name">' + c.name + '</div></div>';
    }).join('');
}
function renderHardgoodCard(rec, key) {
    var hasColor = !!rec.colorAttribute;
    var colorBlock = hasColor
        ? '<div class="section-label">' + (colorData[rec.colorAttribute] ? colorData[rec.colorAttribute].attribute : 'Color') + '<span class="selected-value" id="colorLabel-' + key + '">Select a color</span></div><div class="swatch-grid" id="swatchGrid-' + key + '"></div>'
        : '';
    var second = secondColorFor(rec);
    if (second) colorBlock += '<div class="section-label">' + second.label + '<span class="selected-value" id="colorLabel2-' + key + '">Select a color</span></div><div class="swatch-grid" id="swatchGrid2-' + key + '"></div>';
    var artBlock = rec.requiresArt
        ? '<div class="section-label">Artwork<span class="selected-value" id="artLabel-' + key + '">Select a design</span></div>' +
          '<div class="art-picker-layout">' +
          '  <div class="art-combo"><input type="text" class="art-input" id="artInput-' + key + '" placeholder="Type a design name or art #…" autocomplete="off"><span class="art-combo-icon">🔍</span><div class="art-dropdown" id="artDropdown-' + key + '"></div><div class="art-error" id="artError-' + key + '">That doesn\'t match an approved design.</div></div>' +
          '  <div class="art-preview" id="artPreview-' + key + '"><div class="art-preview-thumb" id="artPreviewThumb-' + key + '">🖼️</div><div style="min-width:0;"><div class="art-preview-empty" id="artPreviewEmpty-' + key + '">No design previewed yet</div><div id="artPreviewText-' + key + '" style="display:none;"><div class="art-preview-id" id="artPreviewId-' + key + '"></div><div class="art-preview-desc" id="artPreviewDesc-' + key + '"></div><div class="art-preview-status" id="artPreviewStatus-' + key + '"></div></div></div></div>' +
          '</div>'
        : '';
    return '<div class="sku-card" data-hg="' + key + '">' +
        '<div class="product-name">' + rec.baseSKU + '</div>' +
        '<div class="product-desc">' + rec.description + '</div>' +
        rinLineHtml(rec.baseSKU, [{ size: 'OS', sku: rec.skus.OS || rec.baseSKU }]) +
        priceLineHtml(rec.baseSKU, 'OS', rec.skus.OS || rec.baseSKU, rec.prices && rec.prices.OS) +
        moqLineHtml(rec.baseSKU) +
        colorBlock + artBlock +
        '<div class="section-label" style="margin-top:14px;">Quantity</div>' +
        '<div class="size-grid" style="grid-template-columns:120px;"><div class="size-item"><div class="size-label">QTY</div><input type="number" min="0" value="0" class="size-qty-input" id="qty-' + key + '"></div></div>' +
        '<button class="add-btn" onclick="addHardgoodToCart(\'' + key + '\')">Add to Cart</button>' +
        '</div>';
}
function initHardgoodCard(rec, key) {
    hardgoodState[key] = { color: null, color2: null, second: secondColorFor(rec), art: null, rec: rec };
    if (rec.colorAttribute) {
        var list = (colorData[rec.colorAttribute] && colorData[rec.colorAttribute].colors) || [];
        $('#swatchGrid-' + key).html(swatchesHtml(key, list, 'selectHardgoodColor'));
    }
    var second = hardgoodState[key].second;
    if (second) $('#swatchGrid2-' + key).html(swatchesHtml(key, colorData[second.key].colors || [], 'selectHardgoodColor2'));
    if (rec.requiresArt) initArtComboFor(key);
}
function selectHardgoodColor(key, name) {
    hardgoodState[key].color = name;
    $('#swatchGrid-' + key + ' .swatch').removeClass('selected');
    $('#swatchGrid-' + key + ' .swatch[data-name="' + name + '"]').addClass('selected');
    $('#colorLabel-' + key).text(name);
}
function selectHardgoodColor2(key, name) {
    hardgoodState[key].color2 = name;
    $('#swatchGrid2-' + key + ' .swatch').removeClass('selected');
    $('#swatchGrid2-' + key + ' .swatch[data-name="' + name + '"]').addClass('selected');
    $('#colorLabel2-' + key).text(name);
}
/** The color on the order line: one color, or "Pink bear · Navy hoodie" for a bear. */
function hardgoodColorValue(st) {
    if (!st.second) return st.color || '';
    return [st.color ? st.color + ' bear' : '', st.color2 ? st.color2 + ' ' + st.second.word : ''].filter(Boolean).join(' · ');
}
function addHardgoodToCart(key) {
    var st = hardgoodState[key];
    var rec = st.rec;
    if (rec.colorAttribute && !st.color) { alert(st.second ? 'Please select a bear color.' : 'Please select a color.'); return; }
    if (st.second && !st.color2) { alert('Please select a ' + st.second.word + ' color.'); return; }
    if (rec.requiresArt && !st.art) { alert('Please select artwork.'); return; }
    var qty = parseInt($('#qty-' + key).val()) || 0;
    if (qty === 0) { alert('Please enter a quantity.'); return; }
    cart.push({
        productName: rec.baseSKU, sku: systemSku(rec.baseSKU, 'OS', rec.skus.OS || rec.baseSKU), rin: rinFor(rec.baseSKU, 'OS', rec.skus.OS || rec.baseSKU), size: 'OS', quantity: qty,
        category: rec.category, isCustom: rec.requiresArt,
        style: rec.baseSKU, styleDesc: rec.description,
        color: hardgoodColorValue(st), artId: st.art ? (st.art.erpId || st.art.id) : '', artLabel: st.art ? (st.art.source === 'catalog' ? 'Catalog design: ' : '') + st.art.label : '',
        artRequestId: st.art && st.art.requestId ? st.art.requestId : '',
        artFile: artFileRef(st.art),
        cost: costFor(rec.baseSKU, 'OS', rec.skus.OS || rec.baseSKU, rec.prices.OS || rec.prices.S)
    });
    $('#qty-' + key).val(0);
    updateCartBadge();
    flashAdded(key);
}

function flashAdded(key) {
    // Exact match only: one item's key can be part of another's (e.g. "GLASSWARE-1" in "GLASSWARE-10"),
    // and a loose match used to flash several buttons and glue their labels together.
    var btn = $('.sku-card .add-btn').filter(function () {
        var on = this.getAttribute('onclick') || '';
        return on === "addGridToCart('" + key + "')" || on === "addHardgoodToCart('" + key + "')";
    });
    clearTimeout(btn.data('flashTimer'));
    btn.text('✓ Added').css('background', '#2e7d32');
    btn.data('flashTimer', setTimeout(function () { btn.text('Add to Cart').css('background', ''); }, 1000));
}

// ---------------------------------------------------------
// Minimum order quantities (moq-data.js)
// ---------------------------------------------------------
function moqSafe(style) { return typeof moqFor === 'function' ? moqFor(style) : null; }
function moqPillHtml(style) {
    var m = moqSafe(style);
    return m ? '<span class="tier-moq">MOQ ' + m.q + '</span>' : '';
}
function leadTimeSafe(style) { return typeof leadTimeFor === 'function' ? leadTimeFor(style) : ''; }
function moqLineHtml(style) {
    var m = moqSafe(style), lt = leadTimeSafe(style);
    if (!m && !lt) return '';
    return '<div class="moq-line">' +
        (m ? '<span class="moq-badge">Minimum ' + m.q + (m.apparel ? ' per design' : '') + '</span>' : '') +
        (lt ? '<span class="lead-badge" title="How long it takes once it\u2019s ordered. Order at least this far ahead.">\u23F1 Lead time ' + rinEsc(lt) + '</span>' : '') +
        (m && m.note ? '<span class="moq-note">' + rinEsc(m.note) + '</span>' : '') + '</div>';
}
function moqGroupKey(it, m) { return m.key + '|' + (it.artId || ''); }
/** Cart groups below their minimum. Apparel lines with the same art and ink-color tier
 *  count together (garments and colors can be mixed); other items count per style and art. */
function moqShortfalls() {
    var groups = {}, order = [];
    cart.forEach(function (it) {
        var m = moqSafe(it.style);
        if (!m) return;
        var k = moqGroupKey(it, m);
        if (!groups[k]) {
            groups[k] = { key: k, q: m.q, qty: 0, label: (m.apparel ? 'Apparel ' + m.key.replace('APPAREL ', '') + ' color' : String(it.styleDesc || it.productName).replace(/^(SVN|LNP)\s+/, '')) +
                (it.artId ? ' (art ' + it.artId + ')' : '') };
            order.push(k);
        }
        groups[k].qty += it.quantity;
    });
    return order.map(function (k) { return groups[k]; }).filter(function (g) { return g.qty < g.q; });
}
function moqWarningsHtml() {
    var list = moqShortfalls();
    if (!list.length) return '';
    return '<div class="moq-warn"><b>Some items don\u2019t meet the minimum</b>' + list.map(function (g) {
        return '<div>' + rinEsc(g.label) + ': <b>' + g.qty + '</b> of ' + g.q + ' (add ' + (g.q - g.qty) + ' more)</div>';
    }).join('') + '<div class="moq-warn-sub">Each item must meet its minimum before the order can be submitted. Add more pieces, or remove the item.</div></div>';
}
function ensureMoqStyles() {
    if (document.getElementById('moqStyles')) return;
    $('<style id="moqStyles">').text(
        '.tier-moq { display: block; font-weight: 700; font-size: 10px; color: #4a2e6b; }' +
        '.moq-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 6px 0 10px; }' +
        '.moq-line:empty { display: none; } .moq-line .moq-line { margin: 0; }' +
        '.moq-badge { display: inline-block; background: #f1eaf7; color: #4a2e6b; border: 1px solid #d9c8ea; border-radius: 12px; padding: 3px 10px; font-size: 13px; font-weight: 700; }' +
        '.moq-note { font-size: 12px; color: #666; }' +
        '#cartOverlay { z-index: 1050 !important; } #cartDrawer { z-index: 1100 !important; }' +   /* above the top bar, so the drawer's title and \u2715 show */
        '.cart-qty { display: inline-flex; align-items: center; border: 1px solid #cfc3de; border-radius: 8px; overflow: hidden; background: #fff; }' +
        '.cq-btn { width: 30px; height: 30px; border: none; background: #f1eaf7; color: #4a2e6b; font-size: 18px; font-weight: 700; cursor: pointer; line-height: 1; padding: 0; }' +
        '.cq-btn:hover:not(:disabled) { background: #e2d3f0; } .cq-btn:disabled { color: #bbb; cursor: default; }' +
        '.cart-qty-input { width: 54px; height: 30px; border: none; border-left: 1px solid #cfc3de; border-right: 1px solid #cfc3de; text-align: center; font-size: 14px; font-weight: 700; -moz-appearance: textfield; }' +
        '.cart-qty-input::-webkit-outer-spin-button, .cart-qty-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }' +
        '.lead-badge { display: inline-block; background: #e8f3ec; color: #1e5b34; border: 1px solid #bfdcc9; border-radius: 12px; padding: 3px 10px; font-size: 13px; font-weight: 700; }' +
        '.price-line { font-size: 13px; color: #444; margin: 4px 0 2px; } .price-line b { color: #222; }' +
        '.moq-warn { background: #fdecea; border: 1px solid #e57373; color: #b71c1c; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; font-size: 13px; }' +
        '.moq-warn > b { display: block; margin-bottom: 4px; } .moq-warn-sub { font-size: 11px; margin-top: 6px; color: #b71c1c; }' +
        '.cart-line.moq-short { background: #fdecea; border-left: 4px solid #c62828; padding-left: 8px; }' +
        '.moq-short-msg { display: block; color: #c62828; font-size: 11px; font-weight: 700; margin-top: 2px; }' +
        '.submit-order-btn:disabled { background: #bdbdbd !important; cursor: not-allowed; }' +
        '#cartRestored { background: #e8f4fd; border: 1px solid #9fd0f5; padding: 12px 14px; margin: 20px 30px -8px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; }' +
        '#cartRestored .cr-btns { display: flex; gap: 8px; }' +
        '#cartRestored button { padding: 6px 12px; border-radius: 4px; cursor: pointer; font-weight: 600; }' +
        '#cartRestored .cr-view { background: #2196F3; color: #fff; border: none; } #cartRestored .cr-over { background: #fff; color: #c62828; border: 1px solid #e0a0a0; }'
    ).appendTo('head');
}

// ---------------------------------------------------------
// Cart drawer
// ---------------------------------------------------------
function updateCartBadge() {
    var totalQty = cart.reduce(function (s, i) { return s + i.quantity; }, 0);
    $('#cartBadge').text(totalQty).toggle(totalQty > 0);
    $('#topCartBadge').text(totalQty);
    saveCartLocal();
}

// ---------------------------------------------------------
// Saved cart: kept in this browser for CART_SAVE_DAYS, per page and rep,
// so a refresh, closed tab or crash doesn't lose the order. Same idea as
// the AAFES apparel page. Cleared when the order is submitted.
// ---------------------------------------------------------
var CART_SAVE_DAYS = 7;
function cartSaveKey() {
    var email = '';
    try { email = (JSON.parse(sessionStorage.getItem('salesPortalAuth')) || {}).email || ''; } catch (e) {}
    return 'nexcomCart:' + CFG.orderType + ':' + String(email).toLowerCase();
}
function saveCartLocal() {
    try {
        if (!cart.length) { localStorage.removeItem(cartSaveKey()); return; }
        localStorage.setItem(cartSaveKey(), JSON.stringify({
            savedAt: Date.now(), cart: cart,
            facilityId: $('#facilityId').val(), locationName: $('#locationName').val(),
            beginShipDate: $('#beginShipDate').val(), shipByDate: $('#shipByDate').val()
        }));
    } catch (e) { /* storage full or blocked: the page still works, it just can't save */ }
}
function restoreCartLocal() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(cartSaveKey()) || 'null'); } catch (e) {}
    if (!saved || !saved.cart || !saved.cart.length) return;
    ensureMoqStyles();
    if (Date.now() - (saved.savedAt || 0) > CART_SAVE_DAYS * 86400000) { try { localStorage.removeItem(cartSaveKey()); } catch (e) {} return; }
    cart = saved.cart;
    // The store is picked again from the rep's own list (nexcom-locations.js), so it's still checked.
    if (saved.facilityId && window.NexcomLocations && NexcomLocations.selectByShipTo) NexcomLocations.selectByShipTo(saved.facilityId);
    if (saved.beginShipDate && !$('#beginShipDate').val()) $('#beginShipDate').val(saved.beginShipDate);
    if (saved.shipByDate && !$('#shipByDate').val()) $('#shipByDate').val(saved.shipByDate);
    updateCartBadge();
    var pieces = cart.reduce(function (s, i) { return s + (i.quantity || 0); }, 0);
    var when = new Date(saved.savedAt);
    $('#cartRestored').remove();
    $('<div id="cartRestored">').html(
        '<div><strong>🛒 Your cart was saved.</strong> We brought back the ' + cart.length + ' line' + (cart.length === 1 ? '' : 's') +
        ' (' + pieces + ' pieces) you entered ' + when.toLocaleDateString() + ' at ' +
        when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '. Keep going, or start over.</div>' +
        '<div class="cr-btns"><button type="button" onclick="openCart()" class="cr-view">View Cart</button>' +
        '<button type="button" onclick="startOverCart()" class="cr-over">Start Over</button></div>'
    ).insertBefore($('.rep-info-bar').first());
}
function startOverCart() {
    if (!confirm('Empty the saved cart and start a new order?')) return;
    cart = [];
    updateCartBadge();
    renderCartDrawer();
    $('#cartRestored').remove();
}
// Store and dates are saved too, whenever they change.
$(document).on('nexcom:locationSelected nexcom:locationCleared', function () { saveCartLocal(); });
$(document).on('change', '#beginShipDate, #shipByDate', function () { saveCartLocal(); });
function openCart() { renderCartDrawer(); $('#cartDrawer').addClass('open'); $('#cartOverlay').addClass('open'); }
function closeCart() { $('#cartDrawer').removeClass('open'); $('#cartOverlay').removeClass('open'); }
function removeCartItem(i) { cart.splice(i, 1); renderCartDrawer(); updateCartBadge(); }
// Change a line's quantity in the cart: the − / + buttons, or a number typed in the box.
// The lowest is 1; the ✕ removes the line.
function setCartQty(i, q) {
    if (!cart[i]) return;
    q = Math.floor(Number(q));
    if (!(q >= 1)) q = 1;
    if (q > 100000) q = 100000;
    cart[i].quantity = q;
    renderCartDrawer();
    updateCartBadge();
}
function stepCartQty(i, d) { if (cart[i]) setCartQty(i, cart[i].quantity + d); }
$(document).on('change', '.cart-qty-input', function () { setCartQty(Number($(this).data('i')), this.value); });
$(document).on('keydown', '.cart-qty-input', function (e) { if (e.key === 'Enter') { e.preventDefault(); $(this).trigger('change'); } });

function renderCartDrawer() {
    if (!cart.length) { $('#cartItems').html('<p style="color:#888;text-align:center;">Your cart is empty.</p>'); $('#cartTotalQty').text(0); $('.submit-order-btn').prop('disabled', false); return; }
    var short = {};
    moqShortfalls().forEach(function (g) { short[g.key] = g; });
    var html = cart.map(function (item, i) {
        var m = moqSafe(item.style), g = m && short[moqGroupKey(item, m)];
        return '<div class="cart-line' + (g ? ' moq-short' : '') + '">' +
            '<div><b>' + item.productName + '</b><br>' +
            (g ? '<span class="moq-short-msg">Must meet the minimum of ' + g.q + (m.apparel ? ' per design' : '') + ' (' + g.qty + ' in cart)</span>' : '') +
            '<span style="font-size:11px;color:#666;">' + (item.rin ? 'RIN: ' + item.rin + ' · ' : '') + 'SKU: ' + item.sku + ' · Size: ' + item.size + (item.color ? ' · Color: ' + item.color : '') + (item.artId ? ' · Art: ' + item.artId : '') + '</span></div>' +
            '<div style="display:flex;align-items:center;gap:10px;"><span style="text-align:right;">' +
            '<span class="cart-qty"><button type="button" class="cq-btn" onclick="stepCartQty(' + i + ',-1)" aria-label="One less"' + (item.quantity <= 1 ? ' disabled' : '') + '>\u2212</button>' +
            '<input type="number" min="1" class="cart-qty-input" data-i="' + i + '" value="' + item.quantity + '" aria-label="Quantity">' +
            '<button type="button" class="cq-btn" onclick="stepCartQty(' + i + ',1)" aria-label="One more">+</button></span>' +
            '<br><span style="font-size:11px;color:#666;">' + (item.cost ? '$' + (item.cost * item.quantity).toFixed(2) : 'no price') + '</span></span><button onclick="removeCartItem(' + i + ')" title="Remove this line" style="background:none;border:none;color:#c62828;cursor:pointer;font-size:16px;">✕</button></div>' +
            '</div>';
    }).join('');
    $('#cartItems').html(moqWarningsHtml() + html);
    $('.submit-order-btn').prop('disabled', moqShortfalls().length > 0)
        .attr('title', moqShortfalls().length ? 'Every item must meet its minimum first' : '');
    $('#cartTotalQty').text(cart.reduce(function (s, i) { return s + i.quantity; }, 0) + ' · $' +
        cart.reduce(function (s, i) { return s + (i.cost || 0) * i.quantity; }, 0).toFixed(2));
}

// ---------------------------------------------------------
// Submit — mirrors apparel.html's hidden-form POST pattern.
// Backend note: Post.gs needs a process<CFG.orderType>Order()
// function analogous to processApparelOrder(), using
// generatePONumber(..., CFG.poTypeCode) to keep POs separate
// from AAFES and from the other NEXCOM sub-catalog.
// ---------------------------------------------------------
function submitOrder() {
    var required = ['repName', 'repEmail', 'facilityId', 'locationName', 'beginShipDate', 'shipByDate'];
    for (var i = 0; i < required.length; i++) {
        if (!$('#' + required[i]).val()) { alert('Please fill out all required header fields before submitting.'); closeCart(); return; }
    }
    if (!cart.length) { alert('Your cart is empty!'); return; }
    if (moqShortfalls().length) {   // minimums are required: show what's short, in red, in the cart
        openCart();
        $('#cartItems').scrollTop(0);
        return;
    }

    var authData = JSON.parse(sessionStorage.getItem('salesPortalAuth'));
    var orderData = {
        orderType: CFG.orderType,
        poTypeCode: CFG.poTypeCode,
        repName: $('#repName').val(),
        repEmail: $('#repEmail').val(),
        repNumber: authData.repNumber || '',
        // Sales Support: the rep this order is for (nexcom-locations.js). Saved under that rep.
        onBehalfOf: (window.NexcomLocations && NexcomLocations.orderingFor) ? NexcomLocations.orderingFor() : '',
        facilityId: $('#facilityId').val(),
        locationName: $('#locationName').val(),
        beginShipDate: $('#beginShipDate').val(),
        shipByDate: $('#shipByDate').val(),
        orderDate: new Date().toISOString(),
        // Catalog art #s get the licensing suffix (also fixes lines from a cart saved before it was added).
        items: cart.map(function (it) {
            return /^Catalog design/.test(it.artLabel || '') ? $.extend({}, it, { artId: erpArtId(it.artId) }) : it;
        })
    };

    if (!CFG.orderSubmissionUrl) {
        console.warn('CFG.orderSubmissionUrl is not set — printing order payload instead of submitting.', orderData);
        alert('Demo mode: no orderSubmissionUrl configured yet. Order payload logged to console instead of submitted.');
        return;
    }

    var btn = $('.submit-order-btn').prop('disabled', true).text('Submitting...');
    var totalItems = cart.reduce(function (s, i) { return s + i.quantity; }, 0);
    orderData.action = 'nexcomOrder';
    orderData.email = authData.email;
    orderData.token = authData.token || '';

    // JSON through the relay to the NEXCOM script (NexcomOrders.gs).
    fetch(CFG.orderSubmissionUrl, { method: 'POST', body: JSON.stringify(orderData) })
        .then(function (r) { return r.json(); })
        .then(function (r) {
            btn.prop('disabled', false).text('Submit Order');
            if (r && r.sessionExpired) {
                alert('Your login has expired. Please log in again. Your cart was not submitted.');
                sessionStorage.removeItem('salesPortalAuth');
                window.location.href = 'login.html';
                return;
            }
            if (!r || !r.success) {
                alert('❌ The order was not submitted.\n\n' + ((r && r.message) || 'Unknown error.') + '\n\nYour cart is still here.');
                return;
            }
            alert('✅ Order submitted!\n\nPO Number: ' + r.poNumber + '\nStore: ' + (r.store || '') +
                  (orderData.onBehalfOf ? '\nFor: ' + (r.repName || orderData.repName) : '') +
                  '\nTotal items: ' + totalItems + '\n\nA confirmation email is on its way to ' + (r.repEmail || orderData.repEmail) +
                  (orderData.onBehalfOf ? ' (you’re copied)' : '') + '.');
            cart = [];
            updateCartBadge();
            closeCart();
        })
        .catch(function () {
            btn.prop('disabled', false).text('Submit Order');
            alert('❌ Could not reach the server. Your cart is still here. Please try again.');
        });
}

// ---------------------------------------------------------
// Boot
// ---------------------------------------------------------
$(document).ready(function () {
    var auth = requireAuth();
    if (!auth) return;
    renderTopBar(auth);
    $('#repName').val(auth.name);
    $('#repEmail').val(auth.email);
    // Nov 18 2026 meeting: these pages are where reps order existing art, so the title says "(Reorders)".
    var pageLabel = CFG.pageLabel || (CFG.customerLabel + ' (Reorders)');
    $('#pageTitle').text(pageLabel);
    document.title = pageLabel + ' - NEXCOM Ordering';
    if (CFG.logo) $('#programLogo').attr('src', CFG.logo);
    loadEverything();
    restoreCartLocal();
});

// ===========================================================
// Embedded demo data — used only when productsCsvUrl /
// colorsJsonUrl / artCsvUrl are left blank in NEXCOM_CONFIG.
// Real CSV rows use the exact souvenirs-products.csv schema.
// ===========================================================
var DEMO_PRODUCT_ROWS = [
    ['baseSKU','description','image1','image2','image3','price_S_OS','price_M','price_L','price_XL','price_2XL','keywords','isCustom','category','productType','garmentType','colorRange','locCount','colorAttribute','requiresArt','sku_S_OS','sku_M','sku_L','sku_XL','sku_2XL'],
    ['SVNTEE1-2-1','SVN 1-2 Color 1 Loc Core Cotton Tee','','','','8.95','8.95','8.95','8.95','9.95','tee','YES','APPAREL','GRID_TEE','TEE','1-2','1','','YES','SVNTEE1-2-1-S','SVNTEE1-2-1-M','SVNTEE1-2-1-L','SVNTEE1-2-1-XL','SVNTEE1-2-1-XX'],
    ['SVNTEE1-2-2','SVN 1-2 Color 2 Loc Core Cotton Tee','','','','10.95','10.95','10.95','10.95','11.95','tee','YES','APPAREL','GRID_TEE','TEE','1-2','2','','YES','SVNTEE1-2-2-S','SVNTEE1-2-2-M','SVNTEE1-2-2-L','SVNTEE1-2-2-XL','SVNTEE1-2-2-XX'],
    ['SVNTEE3-5-1','SVN 3-5 Color 1 Loc Core Cotton Tee','','','','9.95','9.95','9.95','9.95','10.95','tee','YES','APPAREL','GRID_TEE','TEE','3-5','1','','YES','SVNTEE3-5-1-S','SVNTEE3-5-1-M','SVNTEE3-5-1-L','SVNTEE3-5-1-XL','SVNTEE3-5-1-XX'],
    ['SVNHDY1-2-1','SVN 1-2 Color 1 Loc Fleece Hoodie','','','','19.95','19.95','19.95','19.95','21.95','hoodie','YES','APPAREL','GRID_TEE','HDY','1-2','1','','YES','SVNHDY1-2-1-S','SVNHDY1-2-1-M','SVNHDY1-2-1-L','SVNHDY1-2-1-XL','SVNHDY1-2-1-XX'],
    ['SVNJ35-1','SVN 8" Oreo the Border Collie','','','','','','','','','plush oreo border collie','YES','PLUSH','HARDGOOD','','','', 'PLUSH_BANDANA','YES','SVNJ35-1','','','',''],
    ['SVNBEAR10','SVN 10" Sitting Bear with Jersey','','','','','','','','','plush bear jersey','YES','PLUSH','HARDGOOD','','','', 'PLUSH_BEAR','YES','SVNBEAR10','','','',''],
    ['SVNPTCHCAP','SVN Patch Cap','','','','12.50','','','','','cap patch','YES','CAPS','HARDGOOD','','','', 'PATCH_CAP','YES','SVNPTCHCAP','','','',''],
    ['SVNVD6','SVN 6" x 6" Vinyl Decal','','','','4.25','','','','','decal','YES','DECALS','HARDGOOD','','','','','YES','SVNVD6','','','','']
];
var DEMO_COLOR_DATA = {
    TEE: { label: 'Core Cotton Tee', colors: [ {name:'Ash',hex:'#C8C9C7'},{name:'Jet Black',hex:'#0A0A0A'},{name:'Red',hex:'#CE202B'},{name:'Royal',hex:'#2450A0'},{name:'True Navy',hex:'#1B2A4A'},{name:'White',hex:'#FFFFFF'} ] },
    HDY: { label: 'Fleece Hoodie', colors: [ {name:'Ash',hex:'#C8C9C7'},{name:'Jet Black',hex:'#0A0A0A'},{name:'True Navy',hex:'#1B2A4A'},{name:'Red',hex:'#CE202B'} ] },
    PLUSH_BEAR: { attribute:'Bear Color', colors: [ {name:'Beige',hex:'#D9B99B'},{name:'Pink',hex:'#F1B8C8'},{name:'Blue',hex:'#7EC4E8'},{name:'Cream',hex:'#E9E2D0'} ] },
    PLUSH_BANDANA: { attribute:'Bandana Color', colors: [ {name:'Red',hex:'#CE202B'},{name:'White',hex:'#FFFFFF'},{name:'Purple',hex:'#4B2E83'},{name:'Royal Blue',hex:'#2450A0'},{name:'Black',hex:'#0A0A0A'},{name:'Kelly Green',hex:'#4CBB17'} ] },
    PATCH_CAP: { attribute:'Patch Color', colors: [ {name:'Dk Brown',hex:'#4A2E1E'},{name:'Oatmeal',hex:'#D8CBAE'},{name:'Savannah',hex:'#C9A876'},{name:'Stone',hex:'#B7A98A'},{name:'Khaki',hex:'#C3B091'},{name:'Cork',hex:'#9C7A54'} ] }
};
var DEMO_ART_INDEX = [
    { id: 'N012208_01', label: 'Eagle Crest Full Front', thumbUrl: '', keywords: 'eagle crest' },
    { id: 'N012280_01', label: 'Anchor Script Full Front', thumbUrl: '', keywords: 'anchor script' },
    { id: 'N010441_02', label: 'Flag Wave Back Print', thumbUrl: '', keywords: 'flag wave' },
    { id: 'N011290_01', label: 'Trident Badge', thumbUrl: '', keywords: 'trident badge' }
];
