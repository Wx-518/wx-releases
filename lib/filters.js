const BOTS = new Set(['botrix', 'botrixoficial', 'kickbot', 'nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'tikfinity', 'kicklet', 'logibot', 'mrbeefbot']);
const LINK = /(?:https?:\/\/|www\.)\S+|(?:^|[^\w@.])(?:[a-z0-9-]+\.)+(?:com|net|org|gg|io|me|tv|co|live|xyz|link|shop|store|site|online|app|info|ly|to|sa|ae|kw|ru|club|vip|bet|casino|cc|dev|gl|be)(?:\/\S*)?(?![\w.])/i;
const EMOJI = /\p{Extended_Pictographic}(?:\u200d\p{Extended_Pictographic})*/gu;

const digits = (s) => s.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0);

/** يوحّد أشكال الحروف حتى ما ينفع التحايل بالتشكيل أو التطويل أو تكرار الحروف. */
export function normalize(s) {
  return digits(String(s).normalize('NFKC').toLowerCase())
    .replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/گ|ک/g, 'ك').replace(/ی/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(\p{L})\1+/gu, '$1')
    .replace(/\s+/g, ' ').trim();
}
/** "ك ل م ة" ← "كلمة" */
const joinSpaced = (t) => t.replace(/(?:^|(?<= ))\p{L}(?: \p{L}(?= |$)){2,}/gu, (m) => m.replace(/ /g, '')).replace(/(\p{L})\1+/gu, '$1');
const PREFIX = /^(?:وال|بال|فال|كال|لل|ال|و|ف|ب|يا)(?=\p{L}{2,}$)/u;

export function buildWords(list) { return [...new Set(list.map(normalize).filter(Boolean))]; }

export function hasWord(text, words, mode) {
  if (!words.length) return false;
  const n = normalize(text);
  for (const t of new Set([n, joinSpaced(n)])) {
    if (mode === 'part') { if (words.some((w) => t.includes(w))) return true; continue; }
    const toks = t.split(' ');
    const padded = ` ${t} `, bare = ` ${toks.map((x) => x.replace(PREFIX, '')).join(' ')} `;
    if (words.some((w) => padded.includes(` ${w} `) || bare.includes(` ${w} `))) return true;
  }
  return false;
}

export class Filters {
  constructor(getCfg) { this.getCfg = getCfg; this.recent = new Map(); this.joins = []; this.refresh(); }
  refresh() {
    const f = this.getCfg();
    this.words = buildWords(f.words);
    this.users = new Set(f.users.map((u) => u.toLowerCase().replace(/^((?:tiktok|kick|twitch):)?@/, '$1')));
  }
  isMuted(ev) { if (ev.user?.roles?.includes('owner')) return false; /* صاحب البث لا يُحظر */ const h = ev.user?.handle?.toLowerCase(); return !!h && (this.users.has(h) || this.users.has(`${ev.platform}:${h}`)); }

  /** يرجع سبب الإخفاء أو null. قد يعدّل ev (تغطية الكلمات). */
  check(ev, now = Date.now()) {
    const f = this.getCfg();
    if (this.isMuted(ev)) return 'مستخدم محظور';
    if (!f.enabled) return null;
    const u = ev.user ?? {}, roles = u.roles ?? [];
    const staff = f.exemptStaff && roles.some((r) => r === 'owner' || r === 'mod');

    if (ev.type === 'gift') { if (ev.gift && ev.gift.value * ev.gift.count < f.minGiftValue) return 'هدية أقل من الحد'; }
    if (ev.type === 'like' && ev.count < f.minLikes) return 'لايكات أقل من الحد';
    if (ev.type === 'join') {
      this.joins = this.joins.filter((t) => now - t < 60000);
      if (this.joins.length >= f.joinsPerMinute) return 'دخول كثير';
    }
    if (staff) { if (ev.type === 'join') this.joins.push(now); return null; }
    if (this.words.length && u.name && hasWord(`${u.name} ${u.handle ?? ''}`, this.words, f.wordMode)) return 'اسم فيه كلمة محظورة';

    const text = (ev.parts ?? []).map((p) => (p.t === 'text' ? p.v : ` `)).join('');
    if (ev.type !== 'chat') {
      if (text && hasWord(text, this.words, f.wordMode)) ev.parts = []; // الدعم يظهر بدون رسالته المخالفة
      if (text && f.links && LINK.test(text)) ev.parts = [];
      if (ev.type === 'join') this.joins.push(now);
      return null;
    }
    if (f.bots && (BOTS.has(u.handle?.toLowerCase()) || roles.includes('bot'))) return 'بوت';
    if (f.audience === 'subs' && !roles.some((r) => ['sub', 'mod', 'owner', 'vip'].includes(r))) return 'للمشتركين فقط';
    if (f.commands && /^\s*![\p{L}\p{N}]/u.test(text)) return 'أمر بوت';
    if (f.links && LINK.test(text)) return 'رابط';
    if (f.phones && /(?:\+|00)?\d(?:[\s-]?\d){8,14}/.test(digits(text))) return 'رقم جوال';
    if (f.maxLength && text.length > f.maxLength) return 'رسالة طويلة';
    if (f.maxEmojis) {
      const n = (text.match(EMOJI)?.length ?? 0) + ev.parts.filter((p) => p.t === 'emote').length;
      if (n > f.maxEmojis) return 'إيموجي كثير';
    }
    if (hasWord(text, this.words, f.wordMode)) {
      if (f.wordAction === 'hide') return 'كلمة محظورة';
      for (const p of ev.parts) if (p.t === 'text') p.v = p.v.replace(/\S+/g, (w) => (hasWord(w, this.words, f.wordMode) ? '•••' : w));
      const left = ev.parts.map((p) => (p.t === 'text' ? p.v : ' ')).join('');
      if (hasWord(left, this.words, f.wordMode)) return 'كلمة محظورة'; // عبارة أو حروف مفرقة: ما تتغطى، فتنخفي
    }

    // إزعاج: تكرار وسرعة
    const key = `${ev.platform}:${u.id || u.handle}`;
    const keep = Math.max(f.dupSeconds, f.rateWindow) * 1000;
    const list = (this.recent.get(key) ?? []).filter((x) => now - x.t < keep);
    const sig = normalize(text) || ev.parts.map((p) => p.name ?? p.v).join('');
    const dup = f.dupSeconds && list.filter((x) => x.sig === sig && now - x.t < f.dupSeconds * 1000).length >= 2 /* المرة الثالثة وما بعدها */;
    const fast = f.rateMax && list.filter((x) => now - x.t < f.rateWindow * 1000).length >= f.rateMax;
    list.push({ t: now, sig }); this.recent.set(key, list.slice(-50));
    if (this.recent.size > 5000) for (const [k, v] of this.recent) if (now - v.at(-1).t > keep) this.recent.delete(k);
    if (dup) return 'رسالة مكررة';
    if (fast) return 'إرسال سريع';
    return null;
  }
}
