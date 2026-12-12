# Смена ротации Squad на Linux

Бот по расписанию включает и отключает голосование на сервере Squad. Он обновляет четыре настройки в `Server.cfg` и отправляет одну команду `AdminReloadServerConfig` через RCON.

| Параметр | С 06:00 МСК | С 18:00 МСК |
| --- | --- | --- |
| `MapRotationMode` | `LayerList` | `LayerList_Vote` |
| `UseVoteFactions` | `false` | `true` |
| `UseVoteLevel` | `false` | `true` |
| `UseVoteLayer` | `false` | `true` |

Время и часовой пояс можно изменить. См. [пример конфигурации](config.example.json).

Нужны Node.js 22 или новее, systemd и доступ к файлу настроек игры. npm-пакеты не нужны. В примере сервис работает от пользователя squad с группой squad. Замените их на владельца файла в командах и в User= в файле службы. Пользователю нужна запись в каталог конфига для атомарной замены файла. Если игра в контейнере, подключайте весь каталог ServerConfig, поскольку отдельное монтирование файла может сохранить старую версию.

## Первая установка

Скачайте ZIP через **Code → Download ZIP** или клонируйте репозиторий. Перейдите в каталог с `bot.mjs`. Сверьте путь к Node.js в `ExecStart` с выводом команды `command -v node`.

```sh
node --version
command -v node
node --test check.mjs
sudo install -d -m 755 /opt/map-rotation
sudo install -m 644 bot.mjs rotation.mjs rcon.mjs /opt/map-rotation/
sudo install -m 644 map-rotation.service /etc/systemd/system/
sudo install -m 640 -o root -g squad config.example.json /etc/map-rotation.json
sudoedit /etc/map-rotation.json
```

Укажите реальный абсолютный путь serverCfg с учётом регистра имени файла, адрес, порт и пароль RCON. Используйте локальный адрес или защищённую сеть. Не публикуйте рабочий JSON. Повторная установка примера затрёт настройки.

Время задаётся ежедневно в формате ЧЧ:ММ в часовом поясе timeZone. По умолчанию в 06:00 по Москве включается LayerList (layerListAt), в 18:00 возвращается LayerList_Vote (voteAt). Интервал может проходить через полночь.

Проверьте конфиг без записи и подключения к RCON. Перед запуском сохраните резервную копию игрового файла.

```sh
sudo -u squad /usr/bin/node /opt/map-rotation/bot.mjs /etc/map-rotation.json --check
```

После успешной проверки запустите службу.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now map-rotation
sudo journalctl -u map-rotation -f
```

## Поведение

Сервис сразу применяет текущий режим при запуске. Затем проверяет время каждые пять секунд. Между переключениями ручные изменения сохраняются до следующей границы расписания или перезапуска. После правок JSON выполните `sudo systemctl restart map-rotation`.

Бот меняет MapRotationMode и три флага UseVoteFactions, UseVoteLevel, UseVoteLayer одной записью. Для LayerList все три равны false, для LayerList_Vote — true. Каждый параметр должен встречаться ровно в одной активной строке. При отсутствии строки, дубликатах или неизвестном значении запись блокируется. Если все значения уже нужные и нет незавершённой команды, бот ничего не отправляет.

После изменения бот отправляет AdminReloadServerConfig. При ошибке он повторяет попытку через 30 секунд. Файл /var/lib/map-rotation/reload.pending сохраняет необходимость перезагрузки при рестарте. При потере ответа команда может прийти повторно. Ответ RCON сам по себе не подтверждает, что игра применила режим. При первом запуске проверьте журнал Squad.

Для остановки выполните `sudo systemctl disable --now map-rotation`. Последний режим сохранится. Для отката восстановите исходные значения всех четырёх параметров и отправьте AdminReloadServerConfig через RCON.
