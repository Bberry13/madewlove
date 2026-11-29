import React, { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useAppDispatch } from '../../../shared/hooks/useAppDispatch';
import { sendRecordingThunk } from '../api/recorderThunkApi';
import type { TypeRecording } from '../model/TypeRecording';
import styles from './RecordingForm.module.css';
import { useNavigate } from 'react-router';
import SuccessModal from './SuccessModal';
import { reachGoal } from '../../../shared/lib/metrika';

const FORM_STORAGE_KEY = 'recorder_form_draft';

// В некоторых браузерах (приватный режим, встроенные браузеры соцсетей) localStorage бросает
// ошибку. Она не должна ломать отправку заявки, поэтому обращаемся к хранилищу безопасно.
const safeGetItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const safeSetItem = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // хранилище недоступно: просто не сохраняем
  }
};
const safeRemoveItem = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // хранилище недоступно
  }
};

export const RecordingForm = (): React.JSX.Element => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [modalOpen, setModalOpen] = useState(false);
  const [textModal, setTextModal] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
    setValue,
    control,
    watch,
  } = useForm<TypeRecording>();

  const allChecked = useWatch({
    control,
    name: 'agreeAll',
    defaultValue: false,
  });

  // Восстановление черновика при монтировании
  useEffect(() => {
    const draft = safeGetItem(FORM_STORAGE_KEY);
    if (draft) {
      try {
        const parsed = JSON.parse(draft);
        Object.entries(parsed).forEach(([key, value]) => {
          if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            typeof value === 'undefined'
          ) {
            setValue(key as keyof TypeRecording, value);
          }
        });
      } catch {
        // ignore
      }
    }
  }, [setValue]);

  // Сохраняем черновик при каждом изменении
  useEffect(() => {
    const subscription = watch((values) => {
      safeSetItem(FORM_STORAGE_KEY, JSON.stringify(values));
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  // Не больше 5 заявок в час с одного устройства: защита от случайных повторов и ботов.
  // Раньше лимит был навсегда и без сообщения: клиент, пришедший в пятый раз
  // (например, на следующий этап съёмок), не мог отправить заявку и не понимал почему.
  const MAX_SUBMISSIONS_PER_HOUR = 5;
  const HOUR_MS = 60 * 60 * 1000;
  const STORAGE_KEY = 'recording_submissions';

  const getRecentSubmissionTimes = (): number[] => {
    try {
      const raw = safeGetItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      const now = Date.now();
      return parsed
        .map((item: unknown) =>
          item && typeof item === 'object'
            ? Number((item as { ts?: unknown }).ts)
            : NaN,
        )
        .filter((ts) => Number.isFinite(ts) && now - ts < HOUR_MS);
    } catch (error) {
      console.error('Ошибка чтения из localStorage:', error);
      return [];
    }
  };

  // Храним только время отправки, без персональных данных.
  const saveSubmission = () => {
    const times = [...getRecentSubmissionTimes(), Date.now()];
    safeSetItem(STORAGE_KEY, JSON.stringify(times.map((ts) => ({ ts }))));
  };

  useEffect(() => {
    setValue('personalData', !!allChecked);
    setValue('oferta', !!allChecked);
    setValue('mailing', !!allChecked);
  }, [allChecked, setValue]);

  const onSubmit = async (data: TypeRecording) => {
    if (getRecentSubmissionTimes().length >= MAX_SUBMISSIONS_PER_HOUR) {
      setTextModal(
        'Вы уже отправили несколько заявок. Мы свяжемся с вами в ближайшее время или позвоните нам по телефону.',
      );
      setModalOpen(true);
      return;
    }

    const result = await dispatch(sendRecordingThunk(data));

    if (result.meta?.requestStatus === 'fulfilled') {
      saveSubmission();
      reachGoal('lead_sent');
      reset();
      setModalOpen(true);
      setTextModal('Форма успешно отправлена!');
      safeRemoveItem(FORM_STORAGE_KEY); // Очищаем черновик после отправки
    }
    if (result.meta?.requestStatus === 'rejected') {
      setModalOpen(true);
      const message =
        result.payload?.message || 'Произошла ошибка при отправке формы.';
      setTextModal(
        'Не удалось отправить форму. Попробуйте ещё раз или свяжитесь с нами по телефону.',
      );
      console.error('Ошибка отправки формы:', message);
    }
  };

  return (
    <>
      <form onSubmit={handleSubmit(onSubmit)} className={styles.formContainer}>
        <div className={styles.formTitle}>
          <h3>
            Оставьте заявку <br />
          </h3>
          <span>
            мы свяжемся с вами
            <br className={styles.mobileLineBreak} /> как можно скорее
          </span>
        </div>
        <div className={styles.formItem}>
          <input
            id="name"
            autoComplete="name"
            {...register('name', { required: 'Введите имя' })}
            className={styles.inputField}
            placeholder="Имя"
          />
          {errors.name && (
            <p className={styles.errorText}>{errors.name.message}</p>
          )}
        </div>

        <div className={styles.formItem}>
          <input
            placeholder="Email (необязательно)"
            id="email"
            type="email"
            autoComplete="email"
            {...register('email', {
              pattern: {
                value: /^[^@]+@[^@]+\.[^@]+$/,
                message: 'Некорректный email',
              },
            })}
            className={styles.inputField}
          />
          {errors.email && (
            <p className={styles.errorText}>{errors.email.message}</p>
          )}
        </div>

        <div className={styles.formItem}>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Телефон"
            id="tel"
            {...register('tel', {
              required: 'Введите номер телефона',
              validate: (value) =>
                value.replace(/\D/g, '').length >= 6 ||
                'Введите корректный номер телефона',
            })}
            className={styles.inputField}
          />
          {errors.tel && (
            <p className={styles.errorText}>{errors.tel.message}</p>
          )}
        </div>

        <div className={styles.formItem}>
          <input
            placeholder="Сообщение"
            id="message"
            {...register('message')}
            className={styles.inputField}
          />
        </div>

        <div className={styles.checkboxContainer}>
          <label htmlFor="personalData" className={styles.checkboxLabel}>
            <input
              id="personalData"
              type="checkbox"
              className={styles.realCheckbox}
              {...register('personalData', { required: true })}
            />
            <span className={styles.customCheckbox}></span>
            <div>
              Я согласен на обработку персональных данных, с условиями{' '}
              <span
                className={styles.link}
                onClick={() => {
                  navigate('/politics');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                Политики
              </span>{' '}
              ознакомлен
            </div>
          </label>
          {errors.personalData && (
            <p className={styles.errorText}>Обязательное соглашение</p>
          )}

          <label htmlFor="oferta" className={styles.checkboxLabel}>
            <input
              id="oferta"
              type="checkbox"
              className={styles.realCheckbox}
              {...register('oferta', { required: true })}
            />
            <span className={styles.customCheckbox}></span>
            <span>
              Я согласен с{' '}
              <span
                className={styles.link}
                onClick={() => {
                  navigate('/oferta');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                Офертой
              </span>
            </span>
          </label>
          {errors.oferta && (
            <p className={styles.errorText}>Обязательное согласие</p>
          )}

          <label htmlFor="mailing" className={styles.checkboxLabel}>
            <input
              id="mailing"
              type="checkbox"
              className={styles.realCheckbox}
              {...register('mailing')}
            />
            <span className={styles.customCheckbox}></span>
            <span>
              Я согласен на получение{' '}
              <span
                className={styles.link}
                onClick={() => {
                  navigate('/oferta');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                рассылки
              </span>
            </span>
          </label>
        </div>
        <button
          type="submit"
          disabled={isSubmitting}
          className={styles.submitButton}
        >
          Записаться
        </button>
      </form>
      <SuccessModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        textModal={textModal}
      />
    </>
  );
};
