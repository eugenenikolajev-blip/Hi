# Прозвон байеров в Великобритании: без Apollo Dialer

Исследование и прототип (ноябрь 2026). Цель: сотрудник звонит UK-байерам прямо из нашей CRM.
Каждый звонок записывается, транскрибируется и привязывается к байеру. Звонки, сделанные в Apollo,
подтягиваются туда же.

## TL;DR: рекомендация

**Собственный дайлер на нашем Twilio, встроенный в CRM.** Подписки нет, платим только за минуты.
API наш собственный, поэтому синхронизация с CRM нативная. Прототип уже лежит в [`dialer-poc/`](dialer-poc/):
браузерный звонок, запись по двум каналам, транскрипт и синхронизация звонков из Apollo.

| | Apollo (сейчас) | **Twilio, свой дайлер** |
|---|---|---|
| Абонплата | Advanced Dialer add-on ≈ $119/мес на команду (годовая оплата), без него международных звонков нет | **$0**, плюс аренда UK-номера ≈ $2.5–3.5/мес |
| Минута в UK | кредиты Apollo, тариф по регионам | ≈ $0.016 стационарный / $0.03 мобильный |
| Запись | есть | $0.0025/мин, файл храним у себя |
| Транскрипт | у нас не включён (`transcribed: false` на всех звонках) | Deepgram/Twilio ≈ $0.01–0.03/мин |
| Интеграция с CRM | через API Apollo | нативная: звонок создаётся прямо из карточки байера |

Пример: 1 оператор, ~20 часов разговоров в месяц (1 200 мин), почти все звонки на мобильные.
Получается примерно $40–60/мес на всё. Цены взяты со страниц Twilio, перед бюджетированием сверьтесь с консолью.

---

## 1. Как работает звонок через Twilio

```
Оператор (браузер, CRM)
   │ Twilio Voice JS SDK (WebRTC, микрофон + наушники)
   ▼
Twilio ──POST /voice──► наш сервер отвечает TwiML: <Dial callerId=UK-номер record=dual><Number>+44…</Number></Dial>
   │                         └─ байеру при ответе проигрывается «This call may be recorded…»
   ▼
Байер в UK (обычная телефонная сеть)
   │
   └─ после звонка: POST /recording-status ─► скачиваем WAV ─► транскрипт ─► карточка байера в CRM
```

* Запись **двухканальная** (`record-from-answer-dual`): канал 1 = оператор, канал 2 = байер.
  Транскрипт сразу размечен по ролям, диаризация не нужна.
* `answerOnBridge`: оператор слышит настоящие гудки и «занято» от UK-сети.
* Номер можно вводить в любом формате (`07700 900123`, `0044…`, `+44 (0)20…`), сервер приводит его к `+44…`.
  Разрешены только префиксы из `ALLOWED_PREFIXES`, чтобы случайно не позвонить на дорогие направления.
* Каждый webhook проверяет подпись Twilio. Дашборд закрыт паролем (в CRM будут нормальные логины).

### Что нужно настроить в Twilio (один раз)

1. **UK-номер для Caller ID.** Звонить в UK с американского номера = низкий процент ответов и риск
   фильтрации. Варианты:
   * купить UK-номер в Twilio. Нужен **Regulatory Bundle**: для городского (+44 20…) обязателен UK-адрес,
     PO Box и виртуальный офис не принимают; для мобильного (+44 7…) подходит адрес в любой стране;
     для бизнеса нужна выписка Companies House или аналог. Проверка занимает от нескольких дней;
   * или добавить уже имеющийся UK-номер как **Verified Caller ID**.
2. **Voice Geo Permissions**: включить United Kingdom (Console → Voice → Settings → Geo permissions).
3. **API Key** (Standard) и **TwiML App** с Voice URL = `https://<наш-домен>/voice`.
4. Сервер с публичным HTTPS (для Twilio webhooks). В CRM это будет её же backend.

Запуск прототипа описан в [`dialer-poc/README.md`](dialer-poc/README.md).

## 2. Альтернативы с открытым API (если не строить на Twilio)

| Сервис | Модель | UK, минута | API / запись | Минусы |
|---|---|---|---|---|
| **Twilio** (уже есть) | pay-as-you-go | $0.016 / $0.03 моб. | полный API, WebRTC SDK, запись, транскрипция | дайлер пишем сами (прототип готов) |
| **Telnyx** | pay-as-you-go | $0.002/мин платформа + тариф направления | Voice API + WebRTC SDK, похож на Twilio | новый аккаунт, свой UK KYC |
| **Zadarma** | бесплатная АТС + минуты | $0.008–0.009 / $0.018–0.022 моб. | API, WebRTC-виджет, запись | по правилам Ofcom звонить на UK с UK-номера можно только находясь в UK |
| **CloudTalk** | за пользователя | от ≈ €19–25/польз./мес + минуты | API и webhooks (проверить тариф) | power dialer и AI-транскрипты на старших тарифах |
| **Aircall** | за пользователя | $30 Essentials / $50 Professional | открытый API, webhooks | power dialer только на Professional |
| **JustCall** | за пользователя | от $29/польз., минимум 2 места | API, webhooks | на Team-тарифе нет power dialer; фактически от $58/мес |

Вывод: готовые SaaS-дайлеры с API, сравнимым с Apollo, стоят $30–90 в месяц на пользователя плюс минуты,
а синхронизировать их с CRM всё равно придётся через webhooks. Twilio у нас уже есть и пополнен,
поэтому свой дайлер дешевле и гибче. Если когда-нибудь понадобится ещё дешевле, на Telnyx можно
перейти почти без переписывания: архитектура та же.

## 3. Звонки из Apollo → запись + транскрипт в нашей системе

Проверено на нашем аккаунте Apollo через API:

* В аккаунте **1 932 звонка**. По каждому API отдаёт номер, контакт, компанию, длительность, статус,
  disposition и **`recording_url`**.
* `recording_url` = WAV (стерео, 8 kHz, обе стороны разговора на разных каналах), presigned-ссылка на S3.
  Она живёт ~6 часов, но перевыпускается при каждом запросе к API, поэтому старые записи тоже доступны.
  Скачивание проверено на записи октябрьского звонка, файл открывается.
* Транскрипции Apollo у нас нет (`transcribed: false`, в Conversations нет ни одного звонка),
  поэтому транскрибируем сами тем же модулем, что и для Twilio.

Скрипт [`dialer-poc/apollo-sync.js`](dialer-poc/apollo-sync.js) забирает звонки за последние N часов,
сохраняет копию записи у нас, делает транскрипт и складывает в общую ленту звонков.
Его нужно запускать по расписанию каждые 15–30 минут. Для работы нужен **мастер API-ключ Apollo**.

На сегодня: после звонков сотрудника в Apollo записи можно забрать в любой момент, например вечером.

> Учтите: чтобы из Apollo звонить в UK, нужен тот самый Advanced Dialer add-on.
> Без него Apollo-дайлер работает только на США и Канаду.

## 4. Правила UK (PECR / ICO), которые надо учесть в CRM

* Перед звонком проверять номер по **TPS и CTPS** (корпоративный реестр). Для B2B проверяем по обоим:
  ИП и простые партнёрства считаются физлицами. В CRM стоит хранить флаг и дату проверки.
* **Не скрывать номер**: нужен реальный UK Caller ID. Представляться, от какой компании звоним.
* **Сообщать о записи**: в прототипе байеру при ответе проигрывается автоматическое предупреждение.
* Вести собственный **do-not-call список** и сразу исполнять отказ («не звоните мне»).
* Записи и транскрипты являются персональными данными (UK GDPR): нужны срок хранения и ограничение доступа.

## 5. Что нужно от вас для запуска

1. Какие номера уже есть в Twilio? Есть ли среди них UK (+44)? Если нет: мобильный или городской
   (для городского нужен UK-адрес)?
2. Twilio: Account SID, Auth Token, API Key/Secret (в env сервера, **не в репозиторий**).
3. Ключ для транскрипции: Deepgram (рекомендую, умеет многоканальное аудио) или Twilio Conversational Intelligence.
4. Мастер API-ключ Apollo для синхронизации звонков.
5. Где будет жить CRM (хостинг/домен). Репозиторий `Hi` сейчас **публичный**: CRM с данными байеров
   лучше вести в приватном репозитории.

## Источники

* Twilio Voice pricing, UK: https://www.twilio.com/en-us/voice/pricing/gb
* Twilio UK surcharge: https://support.twilio.com/hc/en-us/articles/4403990577435-Understanding-Surcharge-Pricing-for-Calls-to-UK-Destinations
* Twilio transcription / Conversational Intelligence pricing: https://support.twilio.com/hc/en-us/articles/43223127086235
* Twilio UK regulatory requirements: https://www.twilio.com/en-us/guidelines/gb/regulatory, https://www.twilio.com/docs/phone-numbers/regulatory/faq.md
* Telnyx Voice pricing: https://telnyx.com/pricing/voice-api
* Zadarma UK rates: https://zadarma.com/en/tariffs/calls/united-kingdom/
* Сравнения дайлеров: https://www.cloudtalk.io/kixie-powercall-alternative/, https://rezora.io/blog/justcall-alternatives, https://ecommerceparadise.com/aircall-alternatives/
* Apollo dialer / add-on: https://knowledge.apollo.io/hc/en-us/articles/4409140527757, https://www.trellus.ai/post/apollo-pricing
* ICO, live marketing calls и B2B: https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-direct-marketing-using-live-calls/what-are-the-rules-on-live-direct-marketing-calls/, https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/
* Ofcom, звонки из-за рубежа с UK-номеров: https://www.ofcom.org.uk/phones-and-broadband/scam-calls-and-messages/consultation-tackling-scam-calls-from-abroad
