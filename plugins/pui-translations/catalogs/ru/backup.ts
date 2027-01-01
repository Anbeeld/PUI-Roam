import { formatNumber, formatTime, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/backup";
import { plural } from "./plural.ts";

const WHEN: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const CLOCK: Intl.DateTimeFormatOptions = { timeStyle: "short" };

export const catalog = {
	namespace: "pi.backup",
	locale: "ru",
	messages: {
		kindTitle: "Резервное копирование",
		tickManage: "Управлять",
		enabled: "Создавать резервные копии этого Pi",
		enabledSoon: "Скоро здесь можно будет включить резервное копирование.",
		where: "Куда сохранять копии",
		saveRecoveryKey:
			"Сохраните ключ восстановления в надёжном месте. Он понадобится для восстановления данных для входа.",
		newPlace:
			"При выборе другой папки или компьютера создаётся новая резервная копия. Каждая сессия загрузится туда целиком.",
		chooseTarget: "Выбрать",
		otherTarget: (type: string) => `Хранилище типа ${type}`,
		clear: "Очистить",
		notYet: "Резервной копии пока нет",
		sessions: "Сессии",
		sessionsSynced: "Копии созданы",
		sessionsRetrying: "Повторная попытка",
		sessionsPaused: "Приостановлено",
		sessionsStopped: "Остановлено",
		stateCount: (count: number) => formatNumber(count),
		sessionSynced: "Копия создана",
		sessionStoppedWhy: (error: string) => `Остановлено: ${error}`,
		piSynced: "Копия создана",
		piStoppedWhy: (error: string) => `Остановлено: ${error}`,
		uploading: "Отправка",
		retryingWhy: (error: string) => `Повторная попытка: ${error}`,
		pausedOff: "Приостановлено: резервное копирование выключено",
		pausedNoTarget: "Приостановлено: не выбрано место для копий",
		since: (at: number) => `С ${formatTime(at, WHEN)}`,
		more: "Ещё сессии",
		aSession: "Сессия",
		noSession: "Этой сессии больше нет.",
		targetSuperseded: "Сохранено место для копий, выбранное позднее.",
		policyWaitsForTarget: "Ожидание подходящего хранилища.",
		policyNameOrganization: "Укажите организацию: для хранилища Radius в файле нужно указать, чей это аккаунт.",
		policyTargetFailed: "Не удалось открыть хранилище.",
		policyMachineByKey: 'Укажите ключ компьютера, на котором находится папка: { "thing": "<kind>:<key>" }.',
		folder: "Папка",
		radius: "Ваш аккаунт Radius",
		useRadius: "Сохранять резервные копии в аккаунте Radius",
		radiusSetup: "Чтобы сохранять копии здесь, войдите в аккаунт в разделе «Global → Подключение к Radius».",
		radiusOwner:
			"Чтобы сохранять копии здесь, владелец должен войти в аккаунт в разделе «Global → Подключение к Radius».",
		restoreWhy: "Восстановить Pi из резервной копии",
		restoreFolder: "Папка",
		restoreOnMachine:
			"Папка с копией находится на одном из компьютеров этого Pi. Если при настройке вы пропустили этот компьютер, сначала добавьте его.",
		restoreOnlyThisDevice:
			"Подключено только это устройство. Если копия на другом компьютере, сначала нажмите «Добавить компьютер» и подключите его.",
		restoreMachineReady: "Готов",
		restoreMachineUnavailable: "Недоступен",
		restoreAddMachine: "Добавить компьютер",
		restoreWhose: "Копию какого Pi восстановить?",
		restoreNone: "Здесь нет резервных копий Pi.",
		restoreDetails: (at: number | null, days: number, sessions: number) =>
			`${
				at === null
					? "Дата последней копии неизвестна"
					: days <= 0
						? `Последняя копия сегодня в ${formatTime(at, CLOCK)}`
						: days === 1
							? `Последняя копия вчера в ${formatTime(at, CLOCK)}`
							: `Последняя копия: ${formatTime(at, WHEN)}`
			} · ${formatNumber(sessions)} ${plural(sessions, "сессия", "сессии", "сессий")}`,
		restoreUnnamed: "Pi",
		restoreKey: "Ключ восстановления",
		restoreKeyNote:
			"Необязательно. Ключ восстановления прежнего Pi сохранит данные для входа. Без ключа придётся заново войти в каждый аккаунт.",
		restoreKeyShow: "Показать",
		restoreKeyHide: "Скрыть",
		restoreKeyWrong:
			"Ключ не подходит для расшифровки данных для входа в этой копии. Ничего не изменилось: этот Pi по-прежнему новый.",
		restoreBack: "Назад",
		restoreDone: "Восстановление Pi… Когда всё будет готово, страница перезагрузится.",
		radiusSignedOut: "Сейчас этот Pi не подключён к аккаунту Radius.",
		radiusOtherOrganization: "Этот Pi подключён к другой организации Radius, не к той, где хранятся его копии.",
		noTargetType: (type: string) => `Здесь нет хранилища резервных копий типа ${type}.`,
		badTargetSettings: (reason: string) => `Настройки не подходят для этого хранилища резервных копий: ${reason}`,
		machineUnavailable: "Компьютер с этой папкой сейчас недоступен.",
		folderMissing: (path: string) => `Папка ${path} не найдена. Возможно, не подключён диск или сетевой ресурс.`,
		notAFolder: (path: string) => `${path} — не папка.`,
		noAccess: (path: string) => `У Pi нет прав на запись в ${path}.`,
		notAbsolute: (path: string) => `${path} — неполный путь. Укажите путь от корня файловой системы компьютера.`,
		insidePiData: "Нельзя сохранять резервные копии внутри папки данных самого Pi.",
		noTarget: "Сначала выберите, куда сохранять резервные копии.",
		notNewPi: "Этот Pi уже используется. Восстановление заменило бы его данные.",
		noBackupThere: (device: string) => `Здесь нет резервной копии устройства «${device}».`,
		restoring: "Восстановление уже идёт.",
		uploadFailed: "Не удалось отправить данные.",
		stoppedDiverged: "Другой Pi первым продолжил эту сессию. История в резервной копии расходится с историей сессии.",
		stoppedBehind: "В сессии потеряны изменения, которые уже есть в её резервной копии.",
		stoppedRefused: "Хранилище резервных копий отказалось принять данные.",
		invalidTarget: "Чтобы продолжить резервное копирование, измените хранилище.",
		catchUpFailed: "Уже 7 дней не удаётся создать копию этой сессии. При открытии сессии Pi попробует ещё раз.",
		restoreCancelled: "Восстановление отменено. Ничего не изменилось: этот Pi по-прежнему новый.",
		restoreFailed: "Восстановление не удалось. Ничего не изменилось: этот Pi по-прежнему новый.",
		restoreStaged: "Восстановление завершено. Pi перезапускается с восстановленными данными.",
		restoreReloaded:
			"Восстановление прервано из-за перезагрузки плагина резервного копирования. Ничего не изменилось: этот Pi по-прежнему новый.",
		restoreStuck:
			"Произошёл сбой, когда восстановленный Pi уже был выбран для запуска. Отменить выбор не удалось. Сейчас Pi не принимает изменения, а при следующем запуске может загрузиться восстановленный Pi.",
		restorePulling: (done: number, total: number) =>
			total === 0
				? "Восстановление Pi…"
				: `Восстановление Pi… Сессий: ${formatNumber(done)} из ${formatNumber(total)}`,
		restoreElsewhere: "Изменения, внесённые в других местах во время восстановления, не сохранятся.",
		restoreCancel: "Отменить",
		notSupervised:
			"После восстановления Pi не перезапустится автоматически, так как запущен на переднем плане (pi-roam server). Сначала запустите его командой pi-roam start, затем начните восстановление.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
