import axios, {
    type AxiosInstance,
    type AxiosResponse,
    type AxiosError,
    type InternalAxiosRequestConfig
} from 'axios';

// Расширение InternalAxiosRequestConfig для добавления свойства sent
interface ExtendedAxiosRequestConfig extends InternalAxiosRequestConfig {
    sent?: boolean;
};

// Создание экземпляра axios с базовой конфигурацией.
// В рабочей сборке обращаемся к API по относительному адресу: запросы идут на тот же адрес сайта
// (и с www, и без www), поэтому браузер не блокирует их как межсайтовые. Раньше адрес был зашит
// как https://madewlove.ru/api, и у посетителей, открывших сайт через www, заявка могла не уходить.
// При локальной разработке по-прежнему используется VITE_API из .env.
export const axiosInstance: AxiosInstance = axios.create({
    baseURL: import.meta.env.PROD ? '/api' : `${import.meta.env.VITE_API}`,
    withCredentials: true
});

// Глобальная переменнная для хранения токена доступа
let accessToken: string = '';

// Функция установки токена доступа
export function setAccessToken(token: string): void {
    accessToken = token;
}

// Интерсептор для обработки запросов (добавление HTTP заголовка)
axiosInstance.interceptors.request.use(
    (config: ExtendedAxiosRequestConfig): ExtendedAxiosRequestConfig => {
        if (config.headers && !config.headers.Authorization) {
            config.headers.Authorization = `Bearer ${accessToken}`
        }

        return config;
    }
);

// Интерсептор для обработки ответов и ошибок
axiosInstance.interceptors.response.use(
    (response: AxiosResponse): AxiosResponse => response,
    async (error: AxiosError) => {
        //  Хранение информации о предыдущем запросе
        const prevRequest: ExtendedAxiosRequestConfig | undefined = error.config;

        // Проверка статуса ответа и метки предыдущего запроса
        if (error.response?.status === 403 && prevRequest && !prevRequest.sent) {
            try {
                // Делаем запрос для обновления пары токенов
                // const response = await axios.post('/api/tokens/refresh'); - неверная ручка?
                const response = await axios.post('/api/auth/refresh');

                // Получаем новый токен из ответа
                accessToken = response.data.accessToken;

                // Устанавливаем метку повторного запроса
                prevRequest.sent = true;

                if (prevRequest.headers) {
                    prevRequest.headers.Authorization = `Bearer ${accessToken}`
                }

                // Повторная отправка запроса
                return axiosInstance(prevRequest)
            } catch (refreshError) {
                return Promise.reject(refreshError)
            }
        }

        return Promise.reject(error);
    }
);