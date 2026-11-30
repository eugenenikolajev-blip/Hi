# Звонилка для Buyers Calling CRM (Twilio Functions)

Маленькая страница звонилки, которая живёт в нашем Twilio (Functions & Assets).
Кнопка «Позвонить» в CRM открывает `https://<сервис>.twil.io/dialer.html?to=…&lead=…`,
звонилка сразу набирает номер через браузер (микрофон + наушники), разговор записывается
по двум каналам (оператор | байер), байер слышит предупреждение о записи.

CRM: https://claude.ai/artifact/HRXps86aVSAHhCCX8EDU7v (адрес звонилки хранится в базе CRM: `meta/config.dialer_url`).

## Файлы

| Файл | Доступ | Что делает |
|---|---|---|
| `assets/dialer.html` | public | страница звонилки: код доступа (один раз на компьютере), авто-набор, таймер, mute, сброс |
| `assets/voice-sdk.js` | public | Twilio Voice JS SDK 2.19 |
| `functions/token.js` | public | выдаёт токен Voice после проверки `DIALER_PASSCODE` |
| `functions/voice.protected.js` | protected | Voice URL TwiML App: `<Dial callerId record=dual>` + предупреждение о записи |
| `functions/announce.protected.js` | protected | фраза «This call may be recorded…» байеру после ответа |

## Переменные окружения сервиса

| Имя | Значение |
|---|---|
| `DIALER_PASSCODE` | код доступа к звонилке (сообщить операторам) |
| `API_KEY_SID`, `API_KEY_SECRET` | Standard API Key (создаётся один раз) |
| `TWIML_APP_SID` | TwiML App, у которого Voice URL = `https://<домен>/voice` (POST) |
| `CALLER_ID_UK`, `CALLER_ID_US` | исходящие номера: на +44 звоним с лондонского, на +1 с американского (`CALLER_ID` = запасной) |
| `ALLOWED_PREFIXES` | `+44,+1` |
| `ANNOUNCE_RECORDING` | `true` |

## Установка из сессии Claude (когда доступ к Twilio сохранён в среде)

Среда «Buyers CRM (Twilio)» разрешает `api.twilio.com`, `serverless.twilio.com`, `serverless-upload.twilio.com`.
Ключ Twilio (Basic: Account SID / Auth Token) добавляется человеком в настройках среды → Network secrets
для этих трёх адресов; новая сессия в этой среде его подхватывает.

1. `GET /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers.json`: выбрать номер для `CALLER_ID`.
2. `POST /2010-04-01/Accounts/{AC}/Keys.json`: создать API Key (сохранить SID и secret только в переменных сервиса).
3. Serverless API: создать Service `buyers-dialer` (`UiEditable=true`), Environment `production`,
   загрузить Functions/Assets с указанной видимостью, Build, Deployment. Либо `npx twilio-run deploy`
   из этой папки (переменные `TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN` можно задать фиктивными: прокси подставит настоящий ключ).
4. `POST /2010-04-01/Accounts/{AC}/Applications.json`: TwiML App, `VoiceUrl=https://<домен>/voice`, `VoiceMethod=POST`.
5. Задать переменные окружения сервиса (таблица выше), передеплоить.
6. Проверить в Console → Voice → Settings → Geo permissions, что United Kingdom включена.
7. Записать в CRM `meta/config.dialer_url = https://<домен>/dialer.html` (ArtifactData update) — кнопка «Позвонить» появится у всех.
8. Тестовый звонок на свой мобильный.

## Установка вручную через Twilio Console (без Claude)

Console → Functions and Assets → Services → Create Service `buyers-dialer`:
добавить три функции и два asset-файла из этой папки с той же видимостью (Public/Protected),
заполнить Environment Variables, Deploy All. Затем Voice → TwiML Apps → создать App с Voice URL
`https://<домен>/voice`, вписать его SID в `TWIML_APP_SID` и снова Deploy All.

## Установлено 30.11.2026

Сервис `buyers-dialer`, адрес звонилки: https://buyers-dialer-9415.twil.io/dialer.html (TwiML App `buyers-dialer`).
Ключи и код доступа хранятся только в переменных сервиса в Twilio.
