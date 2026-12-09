import { eventSource, event_types, getRequestHeaders, getThumbnailUrl } from '../../../../script.js';
import * as script from '../../../../script.js';
import { power_user } from '../../../power-user.js';
import * as personas from '../../../personas.js';

const MODULE = 'Persona-Quick-List';
const OLD_MODULE = 'Quick-Persona-List';
const VERSION = '2.2.1';
const DEFAULT_AVATAR = 'img/user-default.png';
const LIST_VIEWS = ['all', 'fav', 'char'];
const ACCENTS = [
    ['theme', '테마 따라가기'],
    ['#e8c34a', '옐로'],
    ['#e88aa6', '로즈'],
    ['#8fc29c', '세이지'],
    ['#a99cf0', '라벤더'],
    ['#7fb6e6', '스카이'],
];
const UI_DEFAULTS = {
    accent: 'theme',
    btnShape: 'rounded',
    lockMark: 'ring',
    tap: 'single',
    openTo: 'detail',
    group: 'on',
    scale: 100,
    allMode: 'name',
};


function ctx() {
    return SillyTavern.getContext();
}

function saveSettings() {
    ctx().saveSettingsDebounced();
}

let settingsCache = null;

function settings() {
    const all = ctx().extensionSettings;
    if (settingsCache && all[MODULE] === settingsCache) return settingsCache;

    if (!all[MODULE] && all[OLD_MODULE]) {
        all[MODULE] = structuredClone(all[OLD_MODULE]);
        delete all[OLD_MODULE];
    }
    const s = all[MODULE] ??= {};

    if (!Array.isArray(s.favorites)) s.favorites = [];
    if (Array.isArray(s.customOrder)) {
        const fav = new Set(s.favorites);
        const ordered = s.customOrder.filter(id => fav.has(id));
        s.favorites = [...new Set([...ordered, ...s.favorites])];
    }
    delete s.customOrder;
    delete s.theme;
    if (!s.charOrder || typeof s.charOrder !== 'object') s.charOrder = {};
    if (!s.auOrder || typeof s.auOrder !== 'object') s.auOrder = {};
    s.ui = { ...UI_DEFAULTS, ...(s.ui ?? {}) };
    if (s.ui.lockMark === 'badge') s.ui.lockMark = 'ring';
    if (!LIST_VIEWS.includes(s.lastView)) s.lastView = 'all';

    migrateCharLinks(s);
    settingsCache = s;
    return s;
}

/** Moves v1's own character links into SillyTavern's persona connections. */
function migrateCharLinks(s) {
    const old = s.charPersonas;
    if (!old || typeof old !== 'object' || !personaIds().length) return;
    let moved = 0;
    for (const [charAvatar, ids] of Object.entries(old)) {
        if (!Array.isArray(ids)) continue;
        for (const id of ids) {
            if (!power_user.personas?.[id]) continue;
            const d = descriptor(id);
            d.connections ??= [];
            if (!d.connections.some(c => c.type === 'character' && c.id === charAvatar)) {
                d.connections.push({ type: 'character', id: charAvatar });
                moved++;
            }
        }
        if (ids.length > 1) s.charOrder[charAvatar] = [...ids];
    }
    delete s.charPersonas;
    saveSettings();
    if (moved) console.log(`[${MODULE}] moved ${moved} character link(s) to SillyTavern persona connections`);
}

const ui = () => settings().ui;


const currentAvatar = () => personas.user_avatar;
const nameOf = id => power_user.personas?.[id] ?? id;
const tagOf = id => power_user.persona_descriptions?.[id]?.title ?? '';
const descOf = id => power_user.persona_descriptions?.[id]?.description ?? '';
const personaIds = () => Object.keys(power_user.personas ?? {});
const exists = id => !!id && Object.hasOwn(power_user.personas ?? {}, id);

function descriptor(id) {
    power_user.persona_descriptions ??= {};
    return power_user.persona_descriptions[id] ??= {
        description: '', position: 0, depth: 2, role: 0, lorebook: '', connections: [], title: '',
    };
}

function nameCategory(name) {
    const c = name[0] ?? '';
    if (/[가-힯ᄀ-ᇿ㄰-㆏]/.test(c)) return 1;
    if (/[a-z]/i.test(c)) return 2;
    return 0;
}

function sortedIds() {
    return personaIds().sort((a, b) => {
        const na = nameOf(a), nb = nameOf(b);
        return nameCategory(na) - nameCategory(nb) || na.localeCompare(nb, 'ko');
    });
}

const groupKey = id => nameOf(id).trim();

/** Personas sharing this persona's name ("AU"s), in the user's order. */
function siblings(id) {
    if (ui().group !== 'on' || !exists(id)) return [id];
    const key = groupKey(id);
    const members = personaIds().filter(x => groupKey(x) === key);
    const order = settings().auOrder[key] ?? [];
    const pos = x => {
        const i = order.indexOf(x);
        return i < 0 ? 1e6 + members.indexOf(x) : i;
    };
    return members.sort((a, b) => pos(a) - pos(b));
}

const auLabel = (id, i) => tagOf(id) || `AU ${i + 1}`;

const personaThumbs = (() => {
    try { return getThumbnailUrl('persona', 'test.png', true).includes('&t='); } catch { return false; }
})();

function imgUrl(id) {
    const bust = avatarBust.get(id);
    const url = personaThumbs ? getThumbnailUrl('persona', id) : personas.getUserAvatar(id);
    return bust ? `${url}${url.includes('?') ? '&' : '?'}v=${bust}` : url;
}
const avatarBust = new Map();


const isFav = id => settings().favorites.includes(id);

function toggleFav(id) {
    const fav = settings().favorites;
    const i = fav.indexOf(id);
    if (i >= 0) fav.splice(i, 1); else fav.push(id);
    saveSettings();
    syncPanelStar(id);
}

function currentConnection() {
    try {
        if (typeof personas.getCurrentConnectionObj === 'function') return personas.getCurrentConnectionObj();
    } catch { /* use the fallback below */ }
    const c = ctx();
    if (c.groupId) return { type: 'group', id: c.groupId };
    const avatar = c.characters?.[Number(c.characterId)]?.avatar;
    return avatar ? { type: 'character', id: avatar } : null;
}

function currentChatTarget() {
    const c = ctx();
    const conn = currentConnection();
    if (!conn) return null;
    if (conn.type === 'group') return { ...conn, name: c.groups?.find(g => g.id === conn.id)?.name ?? '그룹' };
    return { ...conn, name: c.characters?.find(ch => ch.avatar === conn.id)?.name ?? c.name2 ?? '캐릭터' };
}

const sameConn = (a, b) => a && b && a.type === b.type && a.id === b.id;

function isLinked(id, conn = currentConnection()) {
    return !!conn && !!power_user.persona_descriptions?.[id]?.connections?.some(c => sameConn(c, conn));
}

function linkedIds(conn = currentConnection()) {
    if (!conn) return [];
    const key = `${conn.type}:${conn.id}`;
    const ids = personaIds().filter(id => isLinked(id, conn));
    const order = settings().charOrder[key] ?? settings().charOrder[conn.id] ?? [];
    const pos = x => {
        const i = order.indexOf(x);
        return i < 0 ? 1e6 + ids.indexOf(x) : i;
    };
    return ids.sort((a, b) => pos(a) - pos(b));
}

function toggleLink(id) {
    const conn = currentConnection();
    if (!conn) {
        toastr.warning('캐릭터 채팅을 연 다음 연결할 수 있어요.');
        return;
    }
    const d = descriptor(id);
    d.connections ??= [];
    if (isLinked(id, conn)) {
        d.connections = d.connections.filter(c => !sameConn(c, conn));
    } else {
        d.connections.push({ type: conn.type, id: conn.id });
        if (!power_user.persona_allow_multi_connections) {
            for (const other of personaIds()) {
                if (other === id) continue;
                const od = power_user.persona_descriptions?.[other];
                if (od?.connections?.some(c => sameConn(c, conn))) od.connections = od.connections.filter(c => !sameConn(c, conn));
            }
        }
    }
    saveSettings();
    try { personas.updatePersonaConnectionsAvatarList?.(); } catch { /* panel not ready */ }
}

function connectionsOf(id) {
    const c = ctx();
    const cur = currentConnection();
    return (power_user.persona_descriptions?.[id]?.connections ?? []).map(conn => {
        if (conn.type === 'group') {
            const g = c.groups?.find(x => x.id === conn.id);
            return { name: g?.name ?? '(삭제된 그룹)', img: null, current: sameConn(conn, cur) };
        }
        const ch = c.characters?.find(x => x.avatar === conn.id);
        return { name: ch?.name ?? '(삭제된 캐릭터)', img: ch ? getThumbnailUrl('avatar', ch.avatar) : null, current: sameConn(conn, cur) };
    }).sort((a, b) => Number(b.current) - Number(a.current));
}

const lockedPersona = () => ctx().chatMetadata?.persona ?? null;

async function togglePin(id) {
    const c = ctx();
    if (!(c.chatId ?? c.getCurrentChatId?.())) {
        toastr.warning('채팅을 연 다음 고정할 수 있어요.');
        return;
    }
    const canNative = typeof personas.setPersonaLockState === 'function';
    if (lockedPersona() === id) {
        if (canNative && currentAvatar() === id) await personas.setPersonaLockState(false, 'chat');
        else {
            delete c.chatMetadata.persona;
            await c.saveMetadata();
        }
    } else {
        if (currentAvatar() !== id) await applyPersona(id, { quiet: true });
        if (canNative) await personas.setPersonaLockState(true, 'chat');
        else {
            c.chatMetadata.persona = id;
            await c.saveMetadata();
        }
    }
    updateButton();
}

async function applyPersona(id, { quiet = false } = {}) {
    const prev = currentAvatar();
    if (prev === id) return;
    await personas.setUserAvatar(id, { toastPersonaNameChange: false });
    updateButton();
    if (quiet || !exists(prev)) return;
    toastr.info('눌러서 되돌리기', `${nameOf(id)}(으)로 바꿨어요`, {
        timeOut: 3500,
        onclick: () => { if (exists(prev)) applyPersona(prev, { quiet: true }).then(render); },
    });
}


function uploadHeaders() {
    const h = getRequestHeaders();
    delete h['Content-Type'];
    return h;
}

function refreshPersonaPanel(id) {
    try { personas.getUserAvatars?.(true, id); } catch { /* panel not rendered */ }
}

async function bustAvatarCache(id) {
    avatarBust.set(id, Date.now());
    await Promise.allSettled([
        fetch(personas.getUserAvatar(id), { cache: 'reload' }),
        personaThumbs ? fetch(getThumbnailUrl('persona', id), { cache: 'reload' }) : null,
    ]);
    if (id === currentAvatar()) {
        const src = imgUrl(id);
        document.querySelectorAll('#chat .mes[is_user="true"][force_avatar="false"] .avatar img').forEach(img => { img.src = src; });
    }
}

async function cropImage(file) {
    const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = reject;
        r.readAsDataURL(file);
    });
    const { Popup, POPUP_TYPE } = ctx();
    if (power_user.never_resize_avatars || !Popup || POPUP_TYPE?.CROP === undefined) return { ok: true, crop: null };
    const dlg = new Popup('프사에서 보일 부분을 골라 주세요', POPUP_TYPE.CROP, '', { cropImage: dataUrl });
    const result = await dlg.show();
    if (!result) return { ok: false };
    return { ok: true, crop: dlg.cropData ?? null };
}

async function uploadAvatar(id, blob, crop = null) {
    const form = new FormData();
    form.append('avatar', blob, 'avatar.png');
    form.append('overwrite_name', id);
    const url = crop ? `/api/avatars/upload?crop=${encodeURIComponent(JSON.stringify(crop))}` : '/api/avatars/upload';
    const res = await fetch(url, { method: 'POST', headers: uploadHeaders(), cache: 'no-cache', body: form });
    if (!res.ok) throw new Error(await res.text().catch(() => res.statusText) || res.statusText);
    await bustAvatarCache(id);
}

async function fetchBlob(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.statusText);
    return res.blob();
}

const newAvatarId = name => `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '')}.png`;

async function createPersona({ name, title, description, file, crop }) {
    const id = newAvatarId(name);
    if (typeof personas.initPersona === 'function') {
        await personas.initPersona(id, name, description, title);
    } else {
        power_user.personas[id] = name;
        Object.assign(descriptor(id), { description, title });
        saveSettings();
    }
    try {
        await uploadAvatar(id, file ?? await fetchBlob(script.default_user_avatar ?? DEFAULT_AVATAR), file ? crop : null);
    } catch (err) {
        console.error(`[${MODULE}] avatar upload failed`, err);
        toastr.warning('프사를 올리지 못했어요. 나중에 다시 바꿔 주세요.');
    }
    refreshPersonaPanel(id);
    return id;
}

/** New persona with the same name and picture, shown as the next AU. */
async function createAU(sourceId) {
    const name = nameOf(sourceId);
    const id = newAvatarId(name);
    const src = descriptor(sourceId);
    const title = '새 AU';
    const description = '';
    power_user.personas[id] = name;
    power_user.persona_descriptions[id] = {
        description, position: src.position ?? 0, depth: src.depth ?? 2, role: src.role ?? 0,
        lorebook: '', connections: [], title,
    };
    saveSettings();
    try {
        await uploadAvatar(id, await fetchBlob(personas.getUserAvatar(sourceId)));
    } catch (err) {
        console.error(`[${MODULE}] AU avatar copy failed`, err);
        try {
            await uploadAvatar(id, await fetchBlob(script.default_user_avatar ?? DEFAULT_AVATAR));
        } catch { /* persona still exists without a picture */ }
    }
    const key = name.trim();
    const order = siblings(sourceId).filter(x => x !== id);
    order.splice(order.indexOf(sourceId) + 1, 0, id);
    settings().auOrder[key] = order;
    saveSettings();
    try { await eventSource.emit(event_types.PERSONA_CREATED, { avatarId: id, name, description, title }); } catch { /* older ST */ }
    refreshPersonaPanel(id);
    return id;
}

async function deletePersona(id) {
    const res = await fetch('/api/avatars/delete', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ avatar: id }),
    });
    if (!res.ok) throw new Error(res.statusText);

    const name = nameOf(id);
    const rest = siblings(id).filter(x => x !== id);
    delete power_user.personas[id];
    delete power_user.persona_descriptions?.[id];
    if (power_user.default_persona === id) power_user.default_persona = null;

    const s = settings();
    s.favorites = s.favorites.filter(x => x !== id);
    for (const list of [...Object.values(s.charOrder), ...Object.values(s.auOrder)]) {
        const i = list.indexOf(id);
        if (i >= 0) list.splice(i, 1);
    }

    const c = ctx();
    if (c.chatMetadata?.persona === id) {
        delete c.chatMetadata.persona;
        await c.saveMetadata();
    }
    saveSettings();
    try { await eventSource.emit(event_types.PERSONA_DELETED, { avatarId: id, name }); } catch { /* older ST */ }

    if (currentAvatar() === id) {
        const next = rest[0] ?? (exists(power_user.default_persona) ? power_user.default_persona : personaIds()[0]);
        if (next) await personas.setUserAvatar(next, { toastPersonaNameChange: false });
    }
    refreshPersonaPanel();
    updateButton();
    return rest;
}

async function savePersona(id, { name, title, description }, renameIds) {
    const renamed = name !== nameOf(id);
    const oldKey = groupKey(id);
    if (renamed) {
        for (const x of renameIds) {
            const oldName = nameOf(x);
            power_user.personas[x] = name;
            if (x === currentAvatar() && typeof script.setUserName === 'function') script.setUserName(name, { toastPersonaNameChange: false });
            try { await eventSource.emit(event_types.PERSONA_RENAMED, { avatarId: x, oldName, newName: name }); } catch { /* older ST */ }
        }
        const s = settings();
        if (s.auOrder[oldKey] && renameIds.length > 1) {
            s.auOrder[name.trim()] = s.auOrder[oldKey];
            delete s.auOrder[oldKey];
        }
    }

    const d = descriptor(id);
    d.title = title;
    d.description = description;

    if (id === currentAvatar()) {
        power_user.persona_description = description;
        try { personas.setPersonaDescription?.(); } catch { /* panel not ready */ }
    }
    const tile = document.querySelector(`#user_avatar_block .avatar-container[data-avatar-id="${CSS.escape(id)}"]`);
    if (tile) {
        tile.querySelector('.ch_description')?.replaceChildren(document.createTextNode(description));
        const info = tile.querySelector('.ch_additional_info');
        if (info) info.textContent = title;
        if (renamed) tile.querySelector('.ch_name')?.replaceChildren(document.createTextNode(name));
    }
    saveSettings();
    try { await eventSource.emit(event_types.PERSONA_UPDATED, id); } catch { /* older ST */ }
    updateButton();
}


const state = {
    open: false,
    view: 'detail',
    detailId: null,
    followCurrent: true,
    create: false,
    base: null,
    draft: null,
    editOrder: false,
    auMenu: false,
    auEdit: false,
    connOpen: false,
    busy: false,
    expanded: new Set(),
    lastTap: { id: null, t: 0 },
};

let menuEl = null;
let scrollMemo = 0;

const detailTarget = () => state.detailId && exists(state.detailId) ? state.detailId : currentAvatar();

const snapshot = id => ({
    name: id ? nameOf(id) : '',
    title: id ? tagOf(id) : '',
    description: id ? descOf(id) : '',
});

function loadDraft() {
    const id = state.create ? null : detailTarget();
    state.detailId = id;
    state.base = snapshot(id);
    state.draft = { ...state.base, file: null, crop: null, preview: null };
    state.auMenu = false;
    state.auEdit = false;
    state.connOpen = false;
}

function isDirty() {
    if (state.view !== 'detail' || !state.draft) return false;
    if (state.create) return !!(state.draft.name.trim() || state.draft.title.trim() || state.draft.description.trim() || state.draft.file);
    return ['name', 'title', 'description'].some(k => state.draft[k] !== state.base[k]);
}

function guard(next) {
    if (!isDirty()) return next();
    ask(
        state.create ? '만들던 페르소나가 있어요' : '저장하지 않은 변경사항이 있어요',
        state.create ? '그냥 나가면 입력한 내용이 사라져요.' : '저장하지 않고 나가면 고친 내용이 사라져요.',
        [
            { label: '계속 편집' },
            { label: '버리기', fn: () => { state.create = false; loadDraft(); next(); } },
            { label: state.create ? '만들고 나가기' : '저장하고 나가기', primary: true, fn: async () => { if (await saveDraft()) next(); } },
        ],
    );
}


const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (name, extra = '') => `<i class="fa-solid fa-${name}${extra}" aria-hidden="true"></i>`;

let lastHeader = '';

function render() {
    if (!menuEl) return;
    menuEl.style.setProperty('--qpl-zoom', String(ui().scale / 100));
    const body = state.view === 'detail' ? detailHTML() : state.view === 'settings' ? settingsHTML() : listHTML();
    const header = headerHTML();
    const bodyEl = menuEl.querySelector(':scope > .qpl-body');
    if (bodyEl && header === lastHeader) {
        bodyEl.innerHTML = body;
    } else {
        menuEl.innerHTML = `${header}<div class="qpl-body">${body}</div>`;
        lastHeader = header;
    }
    for (const tab of menuEl.querySelectorAll('.qpl-tab')) {
        const on = state.view === tab.dataset.view && !(state.create && tab.dataset.view === 'detail');
        tab.classList.toggle('on', on);
        tab.classList.toggle('has', tab.dataset.has === 'true');
        tab.setAttribute('aria-pressed', String(on));
    }
    const list = menuEl.querySelector('.qpl-list');
    if (list) list.scrollTop = scrollMemo;
    syncFooter();
}

function renderKeepScroll() {
    const list = menuEl?.querySelector('.qpl-list');
    if (list) scrollMemo = list.scrollTop;
    render();
}

function headerHTML() {
    if (state.editOrder) {
        return `<div class="qpl-head"><div class="qpl-head-title">${icon('grip-lines')}순서 편집</div>
            <button class="qpl-btn qpl-primary" data-act="order-done">${icon('check')}완료</button></div>`;
    }
    const target = currentChatTarget();
    const tabs = [
        { v: 'detail', ic: 'id-card', label: '현재 페르소나' },
        { v: 'all', ic: 'masks-theater', label: '전체' },
        { v: 'fav', ic: 'star', label: '즐겨찾기', has: settings().favorites.some(exists) },
        { v: 'char', ic: 'user', label: target ? `${target.name} 연결` : '캐릭터 연결', has: linkedIds().length > 0 },
    ];
    const tab = t => `<button class="qpl-tab" data-view="${t.v}" data-has="${!!t.has}" title="${esc(t.label)}" aria-label="${esc(t.label)}">${icon(t.ic)}</button>`;
    return `<div class="qpl-head">
        <div class="qpl-brand">${icon('masks-theater')}페르소나QL</div>
        ${tabs.map(tab).join('')}
        <span class="qpl-sep"></span>
        ${tab({ v: 'settings', ic: 'gear', label: '설정' })}
    </div>`;
}

function rowHTML(id, { edit = false, auIndex = -1 } = {}) {
    const au = auIndex >= 0;
    const cur = id === currentAvatar();
    const sibs = !au && state.view !== 'all' ? siblings(id) : null;
    const title = au ? auLabel(id, auIndex) : nameOf(id);
    const sub = au ? '' : (tagOf(id) || (sibs && sibs.length > 1 ? `AU ${sibs.indexOf(id) + 1}` : ''));
    const locked = lockedPersona() === id;
    const linked = isLinked(id);
    const fav = isFav(id);
    return `<div class="qpl-row${cur ? ' cur' : ''}${au ? ' au' : ''}" data-id="${esc(id)}">
        ${edit ? `<span class="qpl-drag" aria-label="끌어서 순서 변경">${icon('grip-vertical')}</span>` : ''}
        <span class="qpl-av"><img src="${esc(imgUrl(id))}" alt=""></span>
        <span class="qpl-txt"><span class="qpl-name">${esc(title)}</span>${sub ? `<span class="qpl-tag">${esc(sub)}</span>` : ''}</span>
        ${edit ? '' : `<span class="qpl-ra-wrap">
            <button class="qpl-ra${fav ? ' on' : ''}" data-ra="fav" title="즐겨찾기" aria-label="즐겨찾기" aria-pressed="${fav}">${icon('star')}</button>
            <button class="qpl-ra${linked ? ' on' : ''}" data-ra="link" title="지금 캐릭터에 연결" aria-label="지금 캐릭터에 연결" aria-pressed="${linked}">${icon('user')}</button>
            <button class="qpl-ra${locked ? ' on' : ''}" data-ra="pin" title="이 채팅에 고정" aria-label="이 채팅에 고정" aria-pressed="${locked}">${icon('thumbtack')}</button>
        </span>`}
    </div>`;
}

function groupHTML(key, members) {
    const cur = members.find(m => m === currentAvatar());
    const rep = cur ?? members[0];
    const open = state.expanded.has(key);
    const sub = cur ? `지금: ${auLabel(cur, members.indexOf(cur))}` : `AU ${members.length}개`;
    let html = `<div class="qpl-row qpl-grp${cur && !open ? ' cur' : ''}" data-id="${esc(rep)}" data-group="${esc(key)}" aria-expanded="${open}">
        <span class="qpl-av"><img src="${esc(imgUrl(rep))}" alt=""><span class="qpl-count">${members.length}</span></span>
        <span class="qpl-txt"><span class="qpl-name">${esc(key)}</span><span class="qpl-tag">${esc(sub)}</span></span>
        <span class="qpl-chev">${icon(open ? 'chevron-up' : 'chevron-down')}</span>
    </div>`;
    if (open) html += members.map((m, i) => rowHTML(m, { auIndex: i })).join('');
    return html;
}

function emptyHTML(ic, title, text) {
    return `<div class="qpl-empty">${icon(ic)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
}

function listHTML() {
    const view = state.view;
    let ids;
    let body;
    let action = '';
    let filter = '';
    if (view === 'all') {
        ids = sortedIds();
        action = `<button class="qpl-foot-btn" data-act="new">${icon('plus')}새 페르소나</button>`;
        if (ui().group === 'on') {
            const groups = new Map();
            for (const id of ids) {
                const k = groupKey(id);
                if (!groups.has(k)) groups.set(k, []);
                groups.get(k).push(id);
            }
            let entries = [...groups.entries()];
            const hasAU = entries.some(([, ms]) => ms.length > 1);
            const mode = hasAU ? ui().allMode : 'name';
            if (mode === 'au') entries = entries.filter(([, ms]) => ms.length > 1);
            if (mode === 'first') entries = [...entries.filter(([, ms]) => ms.length > 1), ...entries.filter(([, ms]) => ms.length < 2)];
            if (hasAU) {
                filter = `<div class="qpl-filter"><div class="qpl-seg" data-set="allMode">${[['name', '이름순'], ['first', 'AU 먼저'], ['au', 'AU만']]
                    .map(([v, l]) => `<button data-v="${v}" aria-pressed="${mode === v}">${l}</button>`).join('')}</div></div>`;
            }
            body = entries.map(([k, ms]) => ms.length > 1 ? groupHTML(k, siblings(ms[0])) : rowHTML(ms[0])).join('');
        } else {
            body = ids.map(id => rowHTML(id)).join('');
        }
    } else {
        const target = currentChatTarget();
        ids = view === 'fav' ? settings().favorites.filter(exists) : linkedIds();
        if (!ids.length) {
            body = view === 'fav'
                ? emptyHTML('star', '즐겨찾기한 페르소나가 없어요', '목록에서 별을 누르면 여기 모여요.')
                : target
                    ? emptyHTML('user', `${target.name}에 연결된 페르소나가 없어요`, '연결해 두면 이 캐릭터와 채팅할 때 자동으로 바뀌어요.')
                    : emptyHTML('user', '열린 캐릭터 채팅이 없어요', '캐릭터 채팅을 열면 연결된 페르소나가 여기 보여요.');
        } else {
            body = ids.map(id => rowHTML(id, { edit: state.editOrder })).join('');
        }
        if (ids.length > 1 && !state.editOrder) action = `<button class="qpl-foot-btn" data-act="order">${icon('arrow-down-short-wide')}순서 편집</button>`;
    }
    const tapLabel = ui().tap === 'double' ? '두 번 탭' : '탭';
    const foot = state.editOrder
        ? '<div class="qpl-foot"><span class="qpl-hint">손잡이를 끌어서 순서를 바꿔요</span></div>'
        : `<div class="qpl-foot"><span class="qpl-hint"><span><b>${tapLabel}</b> 적용</span><span><b>길게</b> 자세히</span></span>${action}</div>`;
    if (!body) body = emptyHTML('layer-group', 'AU로 묶인 페르소나가 없어요', '이름이 같은 페르소나가 생기면 여기 모여요.');
    return `${filter}<div class="qpl-list">${body}</div>${ids.length || action ? foot : ''}`;
}

function detailHTML() {
    const d = state.draft;
    const id = state.create ? null : detailTarget();
    if (!state.create && !exists(id)) {
        return emptyHTML('id-card', '적용된 페르소나가 없어요', '전체 탭에서 페르소나를 골라 주세요.');
    }
    const isCur = !state.create && id === currentAvatar();
    const avatarSrc = d.preview ?? (id ? imgUrl(id) : null);
    const avatar = avatarSrc
        ? `<img src="${esc(avatarSrc)}" alt=""><span class="qpl-cam">${icon('camera')}</span>`
        : `<span class="qpl-ph">${icon('camera')}</span>`;
    const grouped = ui().group === 'on';

    let acts;
    let auRow;
    let pop = '';
    if (state.create) {
        acts = '<div class="qpl-sub">새 페르소나 · 사진을 눌러 추가</div>';
        auRow = `<div class="qpl-aurow"><input class="qpl-ausel qpl-auin" id="qpl-title" value="${esc(d.title)}" placeholder="태그 (AU 이름, 선택)" aria-label="태그" autocomplete="off" spellcheck="false"></div>`;
    } else {
        const sibs = siblings(id);
        const multi = sibs.length > 1;
        const conns = connectionsOf(id);
        const fav = isFav(id);
        const linked = isLinked(id);
        const locked = lockedPersona() === id;
        const target = currentChatTarget();
        acts = `<div class="qpl-acts">
            <button class="qpl-ia${isCur ? ' on' : ''}" data-act="apply" title="${isCur ? '적용 중' : '이 페르소나로 바꾸기'}" aria-label="${isCur ? '적용 중' : '이 페르소나로 바꾸기'}" aria-pressed="${isCur}">${icon('circle-check')}</button>
            <button class="qpl-ia qpl-conn${conns.length ? ' has' : ''}" data-act="conn" title="연결된 캐릭터" aria-label="연결된 캐릭터 ${conns.length}" aria-expanded="${state.connOpen}">${icon('link')}${conns.length ? `<span class="qpl-cnt">${conns.length}</span>` : ''}</button>
            <span class="qpl-asep"></span>
            <button class="qpl-ia${fav ? ' on' : ''}" data-act="fav" title="즐겨찾기" aria-label="즐겨찾기" aria-pressed="${fav}">${icon('star')}</button>
            <button class="qpl-ia${linked ? ' on' : ''}" data-act="link" title="${esc(target ? `${target.name}에 연결` : '지금 캐릭터에 연결')}" aria-label="지금 캐릭터에 연결" aria-pressed="${linked}">${icon('user')}</button>
            <button class="qpl-ia${locked ? ' on' : ''}" data-act="pin" title="이 채팅에 고정" aria-label="이 채팅에 고정" aria-pressed="${locked}">${icon('thumbtack')}</button>
            <span class="qpl-asep"></span>
            ${grouped ? `<button class="qpl-ia qpl-add" data-act="au-new" title="같은 이름·프사로 새 AU" aria-label="새 AU 만들기">${icon('plus')}</button>` : ''}
            <button class="qpl-ia qpl-del" data-act="delete" title="${multi ? '이 AU 삭제' : '페르소나 삭제'}" aria-label="${multi ? '이 AU 삭제' : '페르소나 삭제'}">${icon('trash-can')}</button>
        </div>`;
        if (state.connOpen) {
            pop = `<div class="qpl-cpop"><div class="qpl-cpop-h">연결된 캐릭터 ${conns.length}</div>${conns.length
                ? `<div class="qpl-cpop-l">${conns.map(c => `<div class="qpl-cpop-i${c.current ? ' me' : ''}">${c.img ? `<img src="${esc(c.img)}" alt="">` : `<span class="qpl-cpop-g">${icon('users')}</span>`}<span>${esc(c.name)}</span>${c.current ? '<em>지금 채팅</em>' : ''}</div>`).join('')}</div>`
                : '<div class="qpl-cpop-e">연결된 캐릭터가 없어요</div>'}</div>`;
        }
        const idx = sibs.indexOf(id);
        const label = d.title || (multi ? `AU ${idx + 1}` : '태그 없음');
        const field = state.auEdit
            ? `<input class="qpl-ausel qpl-auin" id="qpl-title" value="${esc(d.title)}" placeholder="${grouped ? 'AU 이름' : '태그'}" aria-label="${grouped ? 'AU 이름' : '태그'}" autocomplete="off" spellcheck="false">`
            : `<button class="qpl-ausel${multi ? '' : ' single'}${d.title ? '' : ' empty'}" data-act="au-menu"${multi ? ` aria-expanded="${state.auMenu}"` : ''}>${multi ? `<span class="qpl-dot${isCur ? ' on' : ''}"></span>` : ''}<span class="qpl-aut">${esc(label)}</span>${multi ? `<span class="qpl-aun">${idx + 1}/${sibs.length}</span>${icon(state.auMenu ? 'chevron-up' : 'chevron-down')}` : ''}</button>`;
        const menu = multi && state.auMenu && !state.auEdit
            ? `<div class="qpl-aumenu" role="listbox">${sibs.map((s, i) => `<div class="qpl-auitem${s === id ? ' on' : ''}" data-au="${esc(s)}" role="option" aria-selected="${s === id}"><span class="qpl-dot${s === currentAvatar() ? ' on' : ''}"></span><span class="qpl-aut">${esc(auLabel(s, i))}</span><span class="qpl-auh" aria-label="끌어서 순서 변경">${icon('grip-lines')}</span></div>`).join('')}</div>`
            : '';
        auRow = `<div class="qpl-aurow">${field}
            <button class="qpl-aubtn" data-act="au-edit" title="${grouped ? 'AU 이름 바꾸기' : '태그 바꾸기'}" aria-label="${grouped ? 'AU 이름 바꾸기' : '태그 바꾸기'}">${icon(state.auEdit ? 'check' : 'pen')}</button>
            ${grouped ? `<button class="qpl-aubtn" data-act="au-prev" title="이전 AU" aria-label="이전 AU"${multi ? '' : ' disabled'}>${icon('arrow-left')}</button>
            <button class="qpl-aubtn" data-act="au-next" title="다음 AU" aria-label="다음 AU"${multi ? '' : ' disabled'}>${icon('arrow-right')}</button>` : ''}
            ${menu}</div>`;
    }

    const foot = state.create
        ? `<div class="qpl-dfoot"><span class="qpl-dstate">이름은 꼭 적어 주세요</span>
            <button class="qpl-btn" data-act="revert">취소</button>
            <button class="qpl-btn qpl-primary" data-act="save">만들기</button></div>`
        : `<div class="qpl-dfoot" hidden><span class="qpl-dstate dirty">저장 안 한 변경사항</span>
            <button class="qpl-btn" data-act="revert">되돌리기</button>
            <button class="qpl-btn qpl-primary" data-act="save">저장</button></div>`;

    return `<div class="qpl-detail">
        <div class="qpl-hero">
            <button class="qpl-dav${isCur ? ' cur' : ''}" data-act="pick" title="프사 바꾸기" aria-label="프사 바꾸기">${avatar}</button>
            <div class="qpl-id">
                <input class="qpl-nm" id="qpl-name" value="${esc(d.name)}" placeholder="이름" aria-label="이름" autocomplete="off" spellcheck="false">
                ${acts}
            </div>
            ${pop}
        </div>
        ${auRow}
        <label class="qpl-desc"><span class="qpl-desc-n" id="qpl-count">${d.description.length.toLocaleString()}자</span>
            <textarea id="qpl-text" aria-label="설명" placeholder="예: {{user}}는 28살 루마니아 고양이 수인이다." spellcheck="false">${esc(d.description)}</textarea></label>
    </div>${foot}
    <input type="file" id="qpl-file" accept="image/*" hidden>`;
}

function settingsHTML() {
    const u = ui();
    const seg = (key, opts) => `<div class="qpl-seg" data-set="${key}">${opts.map(([v, l]) => `<button data-v="${v}" aria-pressed="${u[key] === v}">${l}</button>`).join('')}</div>`;
    const shape = r => `<span class="qpl-shp" style="border-radius:${r}"></span>`;
    return `<div class="qpl-set">
        <h3>모양</h3>
        <div class="qpl-srow"><span class="k">포인트 색<small>T = 실리 테마의 인용문 색</small></span>
            <div class="qpl-sw" data-set="accent">${ACCENTS.map(([v, l]) => `<button class="${v === 'theme' ? 'theme' : ''}" data-v="${v}" ${v === 'theme' ? '' : `style="background:${v}"`} aria-pressed="${u.accent === v}" title="${l}" aria-label="${l}"></button>`).join('')}</div></div>
        <div class="qpl-srow"><span class="k">크기<small>팝업 글자·아이콘 전체</small></span>
            <div class="qpl-range"><input type="range" id="qpl-scale" min="80" max="130" step="5" value="${u.scale}" aria-label="크기"><output id="qpl-scale-out">${u.scale}%</output></div></div>
        <div class="qpl-srow"><span class="k">하단 버튼 모양</span>
            ${seg('btnShape', [['circle', `${shape('50%')}원`], ['rounded', `${shape('3px')}둥근`], ['square', `${shape('0')}네모`]])}</div>
        <div class="qpl-srow"><span class="k">채팅 고정 표시<small>하단 버튼에 보이는 방식</small></span>
            ${seg('lockMark', [['ring', '테두리'], ['none', '안 함']])}</div>
        <h3>목록</h3>
        <div class="qpl-srow"><span class="k">같은 이름 묶기<small>이름이 같으면 AU로 묶어 보여줘요</small></span>
            ${seg('group', [['on', '켜기'], ['off', '끄기']])}</div>
        <h3>동작</h3>
        <div class="qpl-srow"><span class="k">목록에서 적용<small>스크롤하다 닿은 건 무시해요</small></span>
            ${seg('tap', [['single', '한 번 탭'], ['double', '두 번 탭']])}</div>
        <div class="qpl-srow"><span class="k">열면 먼저 보여줄 탭</span>
            ${seg('openTo', [['detail', '현재 페르소나'], ['last', '마지막 목록']])}</div>
        <div class="qpl-ver">페르소나QL ${VERSION}</div>
    </div>`;
}

function syncFooter() {
    if (!menuEl || state.view !== 'detail') return;
    const foot = menuEl.querySelector('.qpl-dfoot');
    if (!foot) return;
    if (state.create) {
        foot.querySelector('[data-act="save"]').disabled = !state.draft.name.trim();
        return;
    }
    const dirty = isDirty();
    if (foot.hidden === dirty) foot.hidden = !dirty;
}

function ask(title, text, buttons) {
    menuEl?.querySelector('.qpl-ask')?.remove();
    const el = document.createElement('div');
    el.className = 'qpl-ask';
    el.innerHTML = `<div class="qpl-ask-card" role="alertdialog" aria-label="${esc(title)}"><b>${esc(title)}</b><p>${esc(text)}</p>
        <div class="qpl-ask-btns">${buttons.map((b, i) => `<button class="qpl-btn${b.primary ? ' qpl-primary' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    el.addEventListener('click', e => {
        e.stopPropagation();
        const i = e.target.closest('[data-i]')?.dataset.i;
        if (i === undefined) return;
        el.remove();
        buttons[Number(i)].fn?.();
    });
    menuEl.appendChild(el);
    el.querySelector('[data-i="0"]')?.focus();
}


function setView(view) {
    if (state.view === view && !state.create) return;
    guard(() => {
        state.view = view;
        state.editOrder = false;
        state.create = false;
        scrollMemo = 0;
        if (LIST_VIEWS.includes(view)) {
            settings().lastView = view;
            saveSettings();
        }
        if (view === 'detail') {
            state.detailId = null;
            state.followCurrent = true;
            loadDraft();
        }
        render();
    });
}

function openDetail(id) {
    guard(() => {
        state.view = 'detail';
        state.detailId = id;
        state.followCurrent = false;
        state.create = false;
        state.editOrder = false;
        loadDraft();
        render();
    });
}

function startCreate() {
    guard(() => {
        state.view = 'detail';
        state.create = true;
        state.detailId = null;
        loadDraft();
        render();
        menuEl.querySelector('#qpl-name')?.focus();
    });
}

async function withBusy(task) {
    if (state.busy) return false;
    state.busy = true;
    menuEl?.classList.add('busy');
    try {
        return await task();
    } catch (err) {
        console.error(`[${MODULE}]`, err);
        toastr.error(`문제가 생겼어요: ${err?.message ?? err}`);
        return false;
    } finally {
        state.busy = false;
        menuEl?.classList.remove('busy');
    }
}

async function saveDraft() {
    const d = state.draft;
    const name = d.name.trim();
    if (!name) {
        toastr.warning('이름을 입력해 주세요.');
        menuEl?.querySelector('#qpl-name')?.focus();
        return false;
    }
    return withBusy(async () => {
        if (state.create) {
            const id = await createPersona({ name, title: d.title.trim(), description: d.description, file: d.file, crop: d.crop });
            state.create = false;
            state.detailId = id;
            state.followCurrent = false;
            loadDraft();
            render();
            toastr.success('새 페르소나를 만들었어요.');
            return true;
        }
        const id = detailTarget();
        const sibs = siblings(id);
        const renameAll = name !== nameOf(id) && sibs.length > 1;
        await savePersona(id, { name, title: d.title.trim(), description: d.description }, renameAll ? sibs : [id]);
        loadDraft();
        render();
        toastr.success(renameAll ? `AU ${sibs.length}개 이름을 모두 바꿨어요.` : '저장했어요.');
        return true;
    });
}

async function pickAvatar(file) {
    if (!file) return;
    const cropped = await cropImage(file);
    if (!cropped.ok) return;
    if (state.create) {
        state.draft.file = file;
        state.draft.crop = cropped.crop;
        if (state.draft.preview) URL.revokeObjectURL(state.draft.preview);
        state.draft.preview = URL.createObjectURL(file);
        render();
        return;
    }
    const id = detailTarget();
    const sibs = siblings(id);
    const run = targets => withBusy(async () => {
        for (const t of targets) await uploadAvatar(t, file, cropped.crop);
        refreshPersonaPanel(id);
        updateButton();
        render();
        toastr.success(targets.length > 1 ? `AU ${targets.length}개 프사를 모두 바꿨어요.` : '프사를 바꿨어요.');
    });
    if (sibs.length < 2) return run([id]);
    ask('프사를 어디에 적용할까요?', `이름이 같은 AU가 ${sibs.length}개 있어요.`, [
        { label: '취소' },
        { label: '이 AU만', fn: () => run([id]) },
        { label: `모두 (${sibs.length}개)`, primary: true, fn: () => run(sibs) },
    ]);
}

function confirmDelete() {
    const id = detailTarget();
    const sibs = siblings(id);
    const multi = sibs.length > 1;
    if (personaIds().length <= 1) {
        toastr.warning('페르소나가 하나뿐이라 지울 수 없어요.');
        return;
    }
    ask(
        multi ? '이 AU를 지울까요?' : '페르소나를 지울까요?',
        multi
            ? `“${nameOf(id)} · ${tagOf(id) || 'AU'}”가 실리에서도 삭제돼요. 되돌릴 수 없어요.`
            : `“${nameOf(id)}”이(가) 실리에서도 삭제돼요. 설명과 프사가 모두 사라지고 되돌릴 수 없어요.`,
        [
            { label: '취소' },
            {
                label: '삭제', primary: true, fn: () => withBusy(async () => {
                    const rest = await deletePersona(id);
                    if (rest.length) {
                        state.detailId = rest[0];
                        state.followCurrent = false;
                    } else {
                        state.view = 'all';
                        state.detailId = null;
                    }
                    loadDraft();
                    render();
                    toastr.success(multi ? 'AU를 삭제했어요.' : '페르소나를 삭제했어요.');
                }),
            },
        ],
    );
}

function newAU() {
    guard(() => withBusy(async () => {
        const id = await createAU(detailTarget());
        state.view = 'detail';
        state.detailId = id;
        state.followCurrent = false;
        loadDraft();
        state.auEdit = true;
        render();
        const input = menuEl.querySelector('#qpl-title');
        input?.focus();
        input?.select();
    }));
}

function toggleAuEdit() {
    state.auEdit = !state.auEdit;
    state.auMenu = false;
    render();
    if (state.auEdit) {
        const input = menuEl.querySelector('#qpl-title');
        input?.focus();
        input?.select();
    }
}


const press = { timer: null, fired: false, moved: false, x: 0, y: 0 };
let lastListScroll = 0;

function onMenuClick(e) {
    if (!e.target.isConnected || state.busy) return;
    const target = e.target;

    // A tap outside an open AU menu or connection list closes it, and still does what was tapped.
    const act = target.closest('[data-act]')?.dataset.act;
    let closed = false;
    if (state.auMenu && !target.closest('.qpl-aurow')) {
        state.auMenu = false;
        closed = true;
    }
    if (state.connOpen && !target.closest('.qpl-cpop') && act !== 'conn') {
        state.connOpen = false;
        closed = true;
    }
    if (closed && (!act || act === 'au-menu')) {
        render();
        return;
    }

    const tab = target.closest('[data-view]');
    if (tab) return setView(tab.dataset.view);

    const setBtn = target.closest('[data-set] [data-v]');
    if (setBtn) {
        const key = setBtn.closest('[data-set]').dataset.set;
        ui()[key] = setBtn.dataset.v;
        saveSettings();
        applyAccent();
        updateButton();
        render();
        return;
    }

    const au = target.closest('[data-au]');
    if (au) {
        if (target.closest('.qpl-auh') || auDrag.justEnded) return;
        if (au.dataset.au === detailTarget()) {
            state.auMenu = false;
            render();
        } else openDetail(au.dataset.au);
        return;
    }

    if (act) return onAction(act);

    const row = target.closest('.qpl-row');
    if (row && !state.editOrder) onRowClick(e, row);
}

function onAction(act) {
    const id = detailTarget();
    switch (act) {
        case 'new': return startCreate();
        case 'order': state.editOrder = true; return render();
        case 'order-done': return finishOrder();
        case 'save': return saveDraft();
        case 'revert':
            if (state.create) {
                state.create = false;
                state.view = 'all';
                loadDraft();
            } else state.draft = { ...state.base, file: null, crop: null, preview: null };
            return render();
        case 'pick': return menuEl.querySelector('#qpl-file')?.click();
        case 'apply': return applyPersona(id).then(render);
        case 'conn': state.connOpen = !state.connOpen; state.auMenu = false; return render();
        case 'fav': toggleFav(id); return render();
        case 'link': toggleLink(id); return render();
        case 'pin': return togglePin(id).then(render);
        case 'delete': return confirmDelete();
        case 'au-menu':
            if (siblings(id).length < 2) return toggleAuEdit();
            state.auMenu = !state.auMenu;
            state.connOpen = false;
            return render();
        case 'au-edit': return toggleAuEdit();
        case 'au-new': return newAU();
        case 'au-prev':
        case 'au-next': {
            const sibs = siblings(id);
            if (sibs.length < 2) return;
            const step = act === 'au-next' ? 1 : -1;
            return openDetail(sibs[(sibs.indexOf(id) + step + sibs.length) % sibs.length]);
        }
    }
}

function onRowClick(e, row) {
    const id = row.dataset.id;
    const ra = e.target.closest('[data-ra]');
    if (ra) {
        const kind = ra.dataset.ra;
        const keep = () => renderKeepScroll();
        if (kind === 'fav') { toggleFav(id); keep(); }
        else if (kind === 'link') { toggleLink(id); keep(); }
        else togglePin(id).then(keep);
        return;
    }
    if (press.fired) { press.fired = false; return; }
    if (press.moved || Date.now() - lastListScroll < 300) return;

    if (row.dataset.group) {
        const key = row.dataset.group;
        if (state.expanded.has(key)) state.expanded.delete(key); else state.expanded.add(key);
        renderKeepScroll();
        return;
    }
    const now = Date.now();
    if (ui().tap === 'single' || (state.lastTap.id === id && now - state.lastTap.t < 320)) {
        state.lastTap = { id: null, t: 0 };
        applyPersona(id).then(renderKeepScroll);
    } else {
        state.lastTap = { id, t: now };
    }
}

function clearPress() {
    clearTimeout(press.timer);
    press.timer = null;
    menuEl?.querySelector('.qpl-row.pressing')?.classList.remove('pressing');
}

function onPointerDown(e) {
    if (state.editOrder) return dragStart(e, listDrag, '.qpl-drag', '.qpl-row');
    if (e.target.closest('.qpl-auh')) return dragStart(e, auDrag, '.qpl-auh', '.qpl-auitem');
    const row = e.target.closest('.qpl-row');
    if (!row || e.target.closest('[data-ra]')) return;
    press.fired = false;
    press.moved = false;
    press.x = e.clientX;
    press.y = e.clientY;
    row.classList.add('pressing');
    press.timer = setTimeout(() => {
        press.timer = null;
        press.fired = true;
        row.classList.remove('pressing');
        scrollMemo = menuEl.querySelector('.qpl-list')?.scrollTop ?? 0;
        openDetail(row.dataset.id);
    }, 450);
}

function onPointerMove(e) {
    if (listDrag.active) return dragMove(e, listDrag);
    if (auDrag.active) return dragMove(e, auDrag);
    if (Math.abs(e.clientX - press.x) > 8 || Math.abs(e.clientY - press.y) > 8) {
        press.moved = true;
        if (press.timer) clearPress();
    }
}

function onPointerUp() {
    if (listDrag.active) return dragEnd(listDrag);
    if (auDrag.active) return dragEnd(auDrag);
    clearPress();
}

function onInput(e) {
    const t = e.target;
    if (t.id === 'qpl-scale') {
        ui().scale = Number(t.value);
        menuEl.style.setProperty('--qpl-zoom', String(ui().scale / 100));
        menuEl.querySelector('#qpl-scale-out').textContent = `${t.value}%`;
        saveSettings();
        return;
    }
    if (!state.draft) return;
    if (t.id === 'qpl-name') state.draft.name = t.value;
    else if (t.id === 'qpl-title') state.draft.title = t.value;
    else if (t.id === 'qpl-text') {
        state.draft.description = t.value;
        const n = menuEl.querySelector('#qpl-count');
        if (n) n.textContent = `${t.value.length.toLocaleString()}자`;
    } else return;
    syncFooter();
}

function onKeyDown(e) {
    if (e.target.id === 'qpl-title' && e.key === 'Enter' && state.auEdit) {
        e.preventDefault();
        state.auEdit = false;
        render();
    }
}

function onChange(e) {
    if (e.target.id === 'qpl-file') {
        const file = e.target.files?.[0];
        e.target.value = '';
        pickAvatar(file);
    }
}


const listDrag = { active: false };
const auDrag = { active: false, justEnded: false };

function dragStart(e, drag, handleSel, itemSel) {
    const handle = e.target.closest(handleSel);
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const item = handle.closest(itemSel);
    const items = [...item.parentElement.querySelectorAll(itemSel)];
    Object.assign(drag, { active: true, item, items, from: items.indexOf(item), to: items.indexOf(item), y: e.clientY, h: item.offsetHeight });
    item.classList.add('dragging');
    handle.setPointerCapture?.(e.pointerId);
}

function dragMove(e, drag) {
    e.preventDefault();
    const { item, items, from, h } = drag;
    const dy = Math.max(-from * h, Math.min((items.length - 1 - from) * h, e.clientY - drag.y));
    item.style.transform = `translateY(${dy}px)`;
    const to = Math.max(0, Math.min(items.length - 1, from + Math.round(dy / h)));
    if (to === drag.to) return;
    drag.to = to;
    items.forEach((el, i) => {
        if (el === item) return;
        let shift = 0;
        if (from < to && i > from && i <= to) shift = -h;
        if (from > to && i >= to && i < from) shift = h;
        el.style.transform = shift ? `translateY(${shift}px)` : '';
    });
}

function dragEnd(drag) {
    const { items, from, to } = drag;
    drag.active = false;
    const ids = items.map(el => el.dataset.id ?? el.dataset.au);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);

    if (drag === auDrag) {
        settings().auOrder[groupKey(ids[0])] = ids;
        saveSettings();
        auDrag.justEnded = true;
        setTimeout(() => { auDrag.justEnded = false; }, 0);
        render();
        return;
    }
    drag.order = ids;
    items.forEach(el => { el.style.transform = ''; el.classList.remove('dragging'); });
    items[from].parentElement.replaceChildren(...ids.map(id => items.find(el => el.dataset.id === id)));
}

function finishOrder() {
    const ids = [...menuEl.querySelectorAll('.qpl-list .qpl-row')].map(el => el.dataset.id);
    const s = settings();
    if (state.view === 'fav') {
        const shown = new Set(ids);
        s.favorites = [...ids, ...s.favorites.filter(x => !shown.has(x))];
    } else {
        const conn = currentConnection();
        if (conn) s.charOrder[`${conn.type}:${conn.id}`] = ids;
    }
    saveSettings();
    state.editOrder = false;
    render();
}


function applyAccent() {
    const a = ui().accent;
    const root = document.documentElement;
    if (a === 'theme') root.style.removeProperty('--qpl-accent-custom');
    else root.style.setProperty('--qpl-accent-custom', a);
}

function openMenu() {
    if (state.open) return;
    state.open = true;
    state.create = false;
    state.editOrder = false;
    state.detailId = null;
    state.followCurrent = true;
    state.view = ui().openTo === 'last' ? settings().lastView : 'detail';
    scrollMemo = 0;
    loadDraft();

    menuEl = document.createElement('div');
    menuEl.id = 'qplMenu';
    menuEl.setAttribute('role', 'dialog');
    menuEl.setAttribute('aria-label', '페르소나QL');
    menuEl.addEventListener('click', onMenuClick);
    menuEl.addEventListener('pointerdown', onPointerDown);
    menuEl.addEventListener('pointermove', onPointerMove);
    menuEl.addEventListener('pointerup', onPointerUp);
    menuEl.addEventListener('pointercancel', () => { press.moved = true; onPointerUp(); });
    menuEl.addEventListener('contextmenu', e => { if (e.target.closest('.qpl-row')) e.preventDefault(); });
    menuEl.addEventListener('input', onInput);
    menuEl.addEventListener('change', onChange);
    menuEl.addEventListener('keydown', onKeyDown);
    menuEl.addEventListener('scroll', e => { if (e.target.classList?.contains('qpl-list')) lastListScroll = Date.now(); }, { capture: true, passive: true });
    menuEl.addEventListener('error', e => {
        const img = e.target;
        if (img instanceof HTMLImageElement && !img.dataset.fallback) {
            img.dataset.fallback = '1';
            img.src = DEFAULT_AVATAR;
        }
    }, true);
    // Inside the bottom form, the popup moves together with the bar when the keyboard opens.
    const host = document.getElementById('form_sheld');
    if (host) host.appendChild(menuEl); else document.body.appendChild(menuEl);
    menuEl.classList.toggle('floating', !host);
    menuEl.addEventListener('focusin', onFieldFocus);
    menuEl.addEventListener('focusout', onFieldBlur);
    render();
}

// While a popup field is focused, let the keyboard overlay the page (VirtualKeyboard API)
// and lift only the popup, instead of the browser resizing and panning the whole page.

const keyboard = navigator.virtualKeyboard;
const isEditable = el => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'range' && el.type !== 'file');
let keyboardOwned = false;
let keyboardRelease = 0;

function setKeyboardOverlay(on) {
    if (!keyboard) return;
    clearTimeout(keyboardRelease);
    if (on === keyboardOwned) return;
    keyboardOwned = on;
    keyboard.overlaysContent = on;
    if (!on) liftMenu(0);
}

function liftMenu(height) {
    if (!menuEl) return;
    const bar = document.getElementById('form_sheld')?.offsetHeight ?? 0;
    menuEl.style.setProperty('--qpl-kb', `${Math.round(height)}px`);
    menuEl.style.setProperty('--qpl-lift', `${Math.max(0, Math.round(height - bar))}px`);
}

function onKeyboardGeometry() {
    if (!keyboardOwned) return;
    const height = keyboard.boundingRect?.height ?? 0;
    liftMenu(height);
    if (height === 0 && !menuEl?.contains(document.activeElement)) setKeyboardOverlay(false);
}

function onFieldFocus(e) {
    if (keyboard && isEditable(e.target)) setKeyboardOverlay(true);
}

function onFieldBlur(e) {
    if (!keyboardOwned) return;
    const next = e.relatedTarget;
    if (next && menuEl?.contains(next)) return;
    if (next && isEditable(next)) return setKeyboardOverlay(false);
    clearTimeout(keyboardRelease);
    keyboardRelease = setTimeout(() => setKeyboardOverlay(false), 700);
}

keyboard?.addEventListener('geometrychange', onKeyboardGeometry);

function closeMenu() {
    if (!state.open) return;
    guard(() => {
        state.open = false;
        clearPress();
        if (state.draft?.preview) URL.revokeObjectURL(state.draft.preview);
        setKeyboardOverlay(false);
        menuEl?.remove();
        menuEl = null;
        lastHeader = '';
    });
}

function toggleMenu() {
    if (state.open) closeMenu(); else openMenu();
}

function onDocumentPointer(e) {
    if (!state.open || state.busy || !e.target.isConnected) return;
    const t = e.target;
    if (t.closest('#qplMenu, #qplBtn, .popup, dialog, #toast-container')) return;
    closeMenu();
}


function addButton() {
    if (document.getElementById('qplBtn')) return true;
    const host = document.getElementById('leftSendForm') ?? document.getElementById('send_form');
    if (!host) return false;
    const btn = document.createElement('div');
    btn.id = 'qplBtn';
    btn.tabIndex = 0;
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', '페르소나QL 열기');
    btn.innerHTML = `<img id="qplBtnImg" alt="" src="${DEFAULT_AVATAR}">`;
    btn.querySelector('img').addEventListener('error', e => {
        const img = e.currentTarget;
        if (img.dataset.fallback) return;
        img.dataset.fallback = '1';
        img.src = DEFAULT_AVATAR;
    });
    btn.addEventListener('click', e => { e.stopPropagation(); toggleMenu(); });
    btn.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleMenu();
        }
    });
    host.appendChild(btn);
    updateButton();
    return true;
}

let buttonFrame = 0;
function updateButton() {
    cancelAnimationFrame(buttonFrame);
    buttonFrame = requestAnimationFrame(() => {
        const btn = document.getElementById('qplBtn');
        if (!btn) return;
        const id = currentAvatar();
        const img = btn.querySelector('img');
        const src = id ? imgUrl(id) : DEFAULT_AVATAR;
        if (img.getAttribute('src') !== src) {
            delete img.dataset.fallback;
            img.src = src;
        }
        const tag = tagOf(id);
        btn.title = id ? (tag ? `${nameOf(id)} — ${tag}` : nameOf(id)) : '페르소나QL';
        btn.dataset.shape = ui().btnShape;
        btn.dataset.mark = ui().lockMark;
        btn.classList.toggle('locked', !!id && lockedPersona() === id);
    });
}


function syncPanelStar(id) {
    const star = document.querySelector(`#user_avatar_block .avatar-container[data-avatar-id="${CSS.escape(id)}"] .qpl-fav-star`);
    if (!star) return;
    const on = isFav(id);
    star.classList.toggle('active', on);
    star.setAttribute('aria-pressed', String(on));
    star.title = on ? '즐겨찾기 해제' : '즐겨찾기';
}

function injectPanelStars() {
    const block = document.getElementById('user_avatar_block');
    if (!block) return;
    for (const tile of block.querySelectorAll('.avatar-container[data-avatar-id]')) {
        if (tile.querySelector('.qpl-fav-star')) continue;
        const id = tile.dataset.avatarId;
        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'qpl-fav-star';
        star.innerHTML = icon('star');
        star.addEventListener('click', e => {
            e.stopPropagation();
            e.preventDefault();
            toggleFav(id);
            if (state.open) renderKeepScroll();
        });
        const anchor = tile.querySelector('.ch_additional_info') ?? tile.querySelector('.ch_name');
        if (anchor) anchor.before(star); else tile.appendChild(star);
        syncPanelStar(id);
    }
}

let panelObserved = false;
function watchPersonaPanel() {
    const block = document.getElementById('user_avatar_block');
    if (!block || panelObserved) return;
    panelObserved = true;
    let queued = false;
    new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            injectPanelStars();
        });
    }).observe(block, { childList: true });
    injectPanelStars();
}


/**
 * SillyTavern applies the chat's persona from one CHAT_CHANGED listener, which waits behind every
 * listener registered before it, so it can land seconds after the chat opens. Running first, apply the
 * same choice right away: chat lock, then a single (or first, without multi-connections) character
 * connection, then the default persona. Several connections are left to SillyTavern's picker.
 */
async function applyChatPersonaEarly() {
    try {
        const c = ctx();
        if (!(c.chatId ?? c.getCurrentChatId?.())) return;
        let target = exists(c.chatMetadata?.persona) ? c.chatMetadata.persona : null;
        if (!target) {
            const conn = currentConnection();
            const connected = conn
                ? Object.entries(power_user.persona_descriptions ?? {})
                    .filter(([id, d]) => exists(id) && d?.connections?.some(x => sameConn(x, conn)))
                    .map(([id]) => id)
                : [];
            if (connected.length > 1 && power_user.persona_allow_multi_connections) return;
            target = connected[0] ?? (exists(power_user.default_persona) ? power_user.default_persona : null);
        }
        if (target && target !== currentAvatar()) await personas.setUserAvatar(target, { toastPersonaNameChange: false });
    } catch (err) {
        console.warn(`[${MODULE}] early persona switch failed`, err);
    }
}

function onContextChanged() {
    updateButton();
    if (!state.open || isDirty() || state.busy || menuEl?.querySelector('.qpl-ask')) return;
    if (state.view === 'detail' && !state.create && (state.followCurrent || !exists(state.detailId))) {
        state.detailId = null;
        loadDraft();
    }
    renderKeepScroll();
}

jQuery(() => {
    try {
        settings();
        applyAccent();

        if (!addButton()) {
            let tries = 0;
            const timer = setInterval(() => {
                if (addButton() || ++tries > 20) clearInterval(timer);
            }, 500);
        }
        watchPersonaPanel();

        eventSource.on(event_types.CHAT_CHANGED, onContextChanged);
        if (typeof eventSource.makeFirst === 'function') eventSource.makeFirst(event_types.CHAT_CHANGED, applyChatPersonaEarly);
        eventSource.on(event_types.SETTINGS_UPDATED, updateButton);
        if (event_types.PERSONA_CHANGED) eventSource.on(event_types.PERSONA_CHANGED, onContextChanged);
        eventSource.on(event_types.APP_READY, () => {
            addButton();
            updateButton();
            watchPersonaPanel();
        });

        document.addEventListener('pointerdown', onDocumentPointer, true);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && state.open && !menuEl?.querySelector('.qpl-ask')) closeMenu();
        });
        console.log(`[${MODULE}] ${VERSION} loaded`);
    } catch (err) {
        console.error(`[${MODULE}] init failed`, err);
    }
});
