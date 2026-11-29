import { Request, Response } from 'express';
import { RecordingService } from '../services/Recording.service.js';

export class RecordingController {
  static async sendMessage(req: Request, res: Response) {
    try {
      // req.body может быть пустым (боты, битый запрос): раньше это роняло сервер.
      const lead = RecordingService.parse(req.body);
      if (!lead) {
        return res.status(400).json({ error: 'Укажите имя и телефон' });
      }

      const userAgent = String(req.get('user-agent') ?? '').slice(0, 300);
      const result = await RecordingService.deliver(lead, userAgent);

      if (!result.saved && !result.email && !result.telegram) {
        return res.status(500).json({ error: 'Ошибка отправки заявки' });
      }
      if (!result.email && !result.telegram) {
        console.error(
          '[lead] ВНИМАНИЕ: заявка сохранена только в файл, письмо и Telegram не доставлены',
        );
      }
      return res
        .status(200)
        .json({ success: true, message: 'Заявка успешно отправлена' });
    } catch (error) {
      console.error('[lead] неожиданная ошибка:', error);
      return res.status(500).json({ error: 'Ошибка отправки заявки' });
    }
  }
}
