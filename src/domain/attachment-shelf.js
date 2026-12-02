import mailCategories from '../data/mail-categories.json' with { type: 'json' };

/**
 * 附件分类:把收件箱里的附件按「船期表收集」那套目录归堆。
 *
 * 规则只认三处证据——发件人、邮件主题、附件名;图片类附件(签名 logo、正文内嵌图、
 * 截图)不算业务附件,直接排除,否则每封邮件都会往分类里灌一堆 120×40 的 logo。
 */

/** 任何拿不到正文内容的图片形态都排掉:按扩展名 + MIME + 是否内嵌。 */
const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'jpe',
  'gif',
  'bmp',
  'webp',
  'ico',
  'svg',
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  'emf',
  'wmf',
]);

/** 归类失败时不硬塞进某个船东:单独一栏,好让人看出规则缺了口。 */
export const UNCLASSIFIED = { id: 'unclassified', name: '未分类' };

/** 附件扩展名(小写,不含点)。 */
export function attachmentExt(filename = '') {
  const match = /\.([a-z0-9]+)$/i.exec(String(filename));
  return match ? match[1].toLowerCase() : '';
}

/** 业务附件 = 不是图片、不是正文内嵌资源的附件。 */
export function isBusinessAttachment(attachment = {}) {
  if (attachment.contentId) return false;
  if (IMAGE_EXTENSIONS.has(attachmentExt(attachment.filename))) return false;
  if (String(attachment.contentType ?? '').toLowerCase().startsWith('image/')) return false;
  return true;
}

/**
 * 一条附件归到哪个分类。
 *
 * 权重:发件人 4 > 主题 3 > 文件名 2(加起来算,命中越多越靠前)。
 * 发件人最贵,因为换主题不等于换人;文件名最便宜,因为船期表文件名常常一个月变一次。
 */
export function classifyAttachment(categories, { subject = '', from = '', filename = '' } = {}) {
  const sender = String(from).toLowerCase();
  const topic = String(subject).toLowerCase();
  const file = String(filename).toLowerCase();
  let best = null;
  for (const category of categories ?? []) {
    const match = category.match ?? {};
    const senderHit = (match.senderIncludes ?? []).some((value) => sender.includes(String(value).toLowerCase()));
    const subjectHit = (match.subjectIncludes ?? []).some((value) => topic.includes(String(value).toLowerCase()));
    const fileHit = (match.filenameIncludes ?? []).some((value) => file.includes(String(value).toLowerCase()));
    const score = (senderHit ? 4 : 0) + (subjectHit ? 3 : 0) + (fileHit ? 2 : 0);
    if (score > (best?.score ?? 0)) {
      best = { category, score, basis: senderHit ? 'sender' : subjectHit ? 'subject' : 'file' };
    }
  }
  return best;
}

/**
 * 邮件索引 → 附件条目(已排除图片),按时间倒序。
 *
 * @param options.messages - `mail.listMessages()` 的结果。
 * @param options.categories - 分类规则,默认内置目录。
 * @returns `{ items, excludedImages }`;`excludedImages` 用来在界面上证明图片确实被排掉了。
 */
export function buildShelf({ messages = [], categories = mailCategories } = {}) {
  const items = [];
  let excludedImages = 0;
  for (const message of messages ?? []) {
    for (const attachment of message.attachments ?? []) {
      if (!isBusinessAttachment(attachment)) {
        excludedImages += 1;
        continue;
      }
      const hit = classifyAttachment(categories, {
        subject: message.subject ?? '',
        from: message.from ?? '',
        filename: attachment.filename ?? '',
      });
      items.push({
        uid: String(message.uid),
        attachmentId: attachment.id,
        filename: attachment.filename ?? '',
        ext: attachmentExt(attachment.filename),
        size: attachment.size ?? 0,
        date: message.date ?? 0,
        subject: message.subject ?? '',
        from: message.from ?? '',
        categoryId: hit?.category.id ?? UNCLASSIFIED.id,
        categoryName: hit?.category.name ?? UNCLASSIFIED.name,
        basis: hit?.basis ?? '',
      });
    }
  }
  items.sort((left, right) => (right.date ?? 0) - (left.date ?? 0) || left.filename.localeCompare(right.filename));
  return { items, excludedImages };
}

/** 侧边栏计数:有邮件的排前面,空分类退到后面并保持目录原顺序。 */
export function categoryCounts(items = [], categories = mailCategories) {
  const counts = new Map();
  for (const item of items) counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
  const order = new Map(categories.map((category, index) => [category.id, index]));
  const rows = categories.map((category) => ({ id: category.id, name: category.name, count: counts.get(category.id) ?? 0 }));
  const unclassified = counts.get(UNCLASSIFIED.id) ?? 0;
  if (unclassified > 0) rows.push({ ...UNCLASSIFIED, count: unclassified });
  rows.sort((left, right) => {
    const emptyLeft = left.count === 0 ? 1 : 0;
    const emptyRight = right.count === 0 ? 1 : 0;
    return emptyLeft - emptyRight || right.count - left.count || (order.get(left.id) ?? 99) - (order.get(right.id) ?? 99);
  });
  return rows;
}

/** 分类 + 关键字筛选(关键字打附件名、主题、发件人)。 */
export function filterShelf(items = [], { category = '', q = '' } = {}) {
  const keyword = String(q ?? '').trim().toLowerCase();
  return items.filter((item) => {
    if (category && category !== 'all' && item.categoryId !== category) return false;
    if (!keyword) return true;
    return `${item.filename} ${item.subject} ${item.from}`.toLowerCase().includes(keyword);
  });
}

export default mailCategories;
