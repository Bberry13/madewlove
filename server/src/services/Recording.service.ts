import nodemailer from 'nodemailer';
import dns from 'node:dns';
import { appendFile } from 'node:fs/promises';
import path from 'node:path';

// smtp.mail.ru publishes IPv4 and IPv6 addresses, but the production VPS
// has no working IPv6 route. Prefer IPv4 to avoid ENETUNREACH.
dns.setDefaultResultOrder('ipv4first');

export type Lead = {
  name: string;
  email: string;
  tel: string;
  message: string;
  personalData: boolean;
  oferta: boolean;
  mailing: boolean;
};

export type DeliveryResult = {
  saved: boolean;
  email: boolean;
  telegram: boolean;
};

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;

const clean = (value: unknown, max: number): string =>
  String(value ?? '')
    .replace(CONTROL_CHARS, ' ')
    .trim()
    .slice(0, max);

const yesNo = (value: boolean): string => (value ? 'Да' : 'Нет');

const leadText = (lead: Lead): string =>
  [
    'Новая заявка с сайта madewlove.ru',
    `Имя: ${lead.name}`,
    `Телефон: ${lead.tel}`,
    `Email: ${lead.email || 'не указан'}`,
    `Сообщение: ${lead.message || 'нет'}`,
    `Согласие на обработку персональных данных: ${yesNo(lead.personalData)}`,
    `Оферта: ${yesNo(lead.oferta)}`,
    `Рассылка: ${yesNo(lead.mailing)}`,
    `Время (МСК): ${new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}`,
  ].join('\n');

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

const getTransporter = () => {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.mail.ru',
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      // Без таймаутов зависшая почта держит запрос посетителя бесконечно.
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transporter;
};

const sendEmail = async (lead: Lead): Promise<void> => {
  const to = process.env.SMTP_ADMIN;
  const user = process.env.SMTP_USER;
  if (!to || !user || !process.env.SMTP_PASS) {
    throw new Error('SMTP не настроен: нужны SMTP_USER, SMTP_PASS и SMTP_ADMIN');
  }
  const info = await getTransporter().sendMail({
    from: process.env.SMTP_FROM || user,
    to,
    replyTo: lead.email || undefined,
    subject: `Новая заявка с сайта: ${lead.name}, ${lead.tel}`,
    text: leadText(lead),
  });
  // Этот след в логах (pm2 logs) показывает, кому именно принял письмо почтовый сервер.
  console.log(
    `[lead] письмо: принято=${JSON.stringify(info.accepted)} отклонено=${JSON.stringify(info.rejected)} ответ=${info.response}`,
  );
  if (info.accepted.length === 0 || info.rejected.length > 0) {
    throw new Error(`Почтовый сервер не принял письмо: ${info.response}`);
  }
};

// Необязательный канал: работает, только если в .env заданы TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID.
const sendTelegram = async (lead: Lead): Promise<boolean> => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return false;
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: leadText(lead) }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(`Telegram вернул HTTP ${response.status}`);
  }
  return true;
};

// Каждая заявка сначала записывается в файл: даже если почта и Telegram не сработали, она не пропадёт.
const saveLead = async (lead: Lead, userAgent: string): Promise<void> => {
  const file = process.env.LEADS_FILE || path.resolve(process.cwd(), 'leads.jsonl');
  const line = JSON.stringify({ receivedAt: new Date().toISOString(), ...lead, userAgent });
  await appendFile(file, line + '\n', { mode: 0o600 });
};

export class RecordingService {
  /** Приводит тело запроса к заявке. Возвращает null, если нет имени или телефона. */
  static parse(body: unknown): Lead | null {
    const data = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const lead: Lead = {
      name: clean(data.name, 100),
      email: clean(data.email, 150),
      tel: clean(data.tel, 40),
      message: clean(data.message, 2000),
      personalData: data.personalData === true,
      oferta: data.oferta === true,
      mailing: data.mailing === true,
    };
    const digits = lead.tel.replace(/\D/g, '');
    if (!lead.name || digits.length < 6) return null;
    return lead;
  }

  static async deliver(lead: Lead, userAgent: string): Promise<DeliveryResult> {
    const [saved, email, telegram] = await Promise.allSettled([
      saveLead(lead, userAgent),
      sendEmail(lead),
      sendTelegram(lead),
    ]);
    if (saved.status === 'rejected') {
      console.error('[lead] не удалось сохранить заявку в файл:', saved.reason);
    }
    if (email.status === 'rejected') {
      console.error('[lead] не удалось отправить письмо:', email.reason);
    }
    if (telegram.status === 'rejected') {
      console.error('[lead] не удалось отправить в Telegram:', telegram.reason);
    }
    return {
      saved: saved.status === 'fulfilled',
      email: email.status === 'fulfilled',
      telegram: telegram.status === 'fulfilled' && telegram.value,
    };
  }
}
