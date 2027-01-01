import { formatBytes, formatNumber, formatTime, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/debug";
import { plural } from "./plural.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "medium" };
const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };
const COMPACT: Intl.NumberFormatOptions = { notation: "compact", maximumFractionDigits: 1 };
const LIST = new Intl.ListFormat("ru", { type: "conjunction" });
const DOLLARS: Intl.NumberFormatOptions = { style: "currency", currency: "USD", maximumFractionDigits: 4 };

function duration(ms: number): string {
	if (ms < 1000) return `${formatNumber(Math.round(ms))} мс`;
	if (ms < 60_000) return `${formatNumber(Math.round(ms / 100) / 10)} с`;
	const minutes = Math.floor(ms / 60_000);
	return `${formatNumber(minutes)} мин ${formatNumber(Math.round((ms % 60_000) / 1000))} с`;
}

function tokens(n: number): string {
	return `${formatNumber(n, COMPACT)} ${n >= 1000 ? "токенов" : plural(n, "токен", "токена", "токенов")}`;
}

export const catalog = {
	namespace: "pi.debug",
	locale: "ru",
	messages: {
		title: "Сведения о сессии",
		loading: "Загрузка…",
		refresh: "Обновить",
		noAccess:
			"Для просмотра сведений о сессии нужна роль редактора: здесь видны системная инструкция агентов и все хранилища сессии.",
		conversation: "Диалог",
		conversationName: (name: string, key: string) => `${name} · ${key}`,
		main: "Основная",
		copy: "Копировать",
		copied: "Скопировано",
		none: "Нет",
		yes: "Да",
		no: "Нет",
		tabOverview: "Обзор",
		tabTrace: "Трассировка",
		tabPrompt: "Инструкция",
		tabContext: "Контекст",
		tabTasks: "Задачи",
		tabData: "Данные",
		tabs: "Разделы сведений о сессии",
		count: (n: number) => formatNumber(n),
		compact: (n: number) => formatNumber(n, COMPACT),
		bytes: (n: number) => formatBytes(n),
		dollars: (n: number) => formatNumber(n, DOLLARS),
		duration,
		moment: (at: number) => formatTime(at, MOMENT),
		clock: (at: number) => formatTime(at, CLOCK),
		estimatedTokens: (n: number) => `~${tokens(n)}`,
		chars: (n: number) => `${formatNumber(n)} ${plural(n, "символ", "символа", "символов")}`,
		entry: (n: number) => `Запись ${formatNumber(n)}`,

		session: "Сессия",
		sessionId: "ID сессии",
		mainConversation: "Основной диалог",
		model: "Модель",
		modelProvider: "Провайдер моделей",
		thinking: "Рассуждение",
		location: "Расположение",
		conversations: "Диалоги",
		runState: "Выполнение",
		lastActivity: "Последняя активность",
		workerProcess: "Рабочий процесс",
		pid: "ID процесса",
		runtime: "Среда выполнения",
		uptime: "Время работы",
		memory: "Память (RSS)",
		heap: "Куча JavaScript",
		heapOf: (used: number, total: number) => `${formatBytes(used)} из ${formatBytes(total)}`,
		storage: "Хранилище",
		folder: "Папка",
		storageNote: "В личной папке рабочего процесса хранятся диалоги, записи, документы и задачи Durable.",
		durable: "Durable",
		scheduling: "Планирование",
		workToRun: "Работа к выполнению",
		nextWake: "Следующее пробуждение",
		liveTasks: "Активные задачи",
		submissions: "Ввод в очереди и в диалоге",
		usage: "Использование",
		usageNote: "Вызовы моделей во всех диалогах, включая неудачные и прерванные.",
		input: "Ввод",
		output: "Вывод",
		cacheRead: "Чтение из кеша",
		cacheWrite: "Запись в кеш",
		cost: "Стоимость",
		runSettings: "Настройки запуска",

		runs: "Запуски",
		modelCalls: "Вызовы моделей",
		toolCalls: "Вызовы инструментов",
		errors: "Ошибки",
		cacheHit: "Попадания в кеш",
		contextPerRequest: "Контекст по запросам",
		contextPerRequestNote: "Входные токены каждого вызова модели. Тёмным показаны токены из кеша провайдера.",
		contextBar: (n: number, cached: number) => `${tokens(n)}, из кеша — ${formatNumber(cached, COMPACT)}`,
		earlierRun: "Начало до первой загруженной записи",
		loadEarlier: "Загрузить предыдущие записи",
		noEntries: "Здесь пока ничего нет.",
		promptChange: (set: readonly string[], removed: readonly string[], toolsAdded: number, toolsRemoved: number) => {
			const parts = [
				set.length > 0 ? `${set.length === 1 ? "задан раздел" : "заданы разделы"} ${LIST.format(set)}` : undefined,
				removed.length > 0
					? `${removed.length === 1 ? "удалён раздел" : "удалены разделы"} ${LIST.format(removed)}`
					: undefined,
				toolsAdded > 0 ? `добавлено инструментов: ${formatNumber(toolsAdded)}` : undefined,
				toolsRemoved > 0 ? `удалено инструментов: ${formatNumber(toolsRemoved)}` : undefined,
			].filter((part) => part !== undefined);
			return parts.length === 0 ? "Инструкция изменена" : `Инструкция изменена: ${parts.join("; ")}`;
		},
		compacted: "Контекст сжат",
		reset: "Контекст сброшен",
		otherEntry: (kind: string) => kind,
		modelCall: (model: string) => model,
		nestedNote: "Вызовы из скрипта показаны друг за другом с указанием длительности.",
		started: "Начало",
		took: "Длительность",
		stopReason: "Причина остановки",
		respondedAs: "Ответ от имени",
		api: "API",
		reasoning: "Рассуждение",
		text: "Текст",
		thinkingChars: "Рассуждение",
		calls: "Вызовы",
		call: "Вызов",
		outcome: "Результат",
		ok: "Успешно",
		failed: "Ошибка",
		unfinished: "Не завершено",
		arguments: "Аргументы",
		role: "Роль",
		called: "Время вызова",
		noResultYet: "Ожидание",
		noResultYetNote: "Результата пока нет: вызов ещё выполняется или работа остановилась до получения ответа",
		images: "Изображения",
		error: "Ошибка",
		showEntry: "Показать запись",
		hideEntry: "Скрыть запись",
		task: "Задача",

		promptInEffect: "Текущая системная инструкция",
		promptNote:
			"Восстановлена по записям pi.system в контексте. Содержание и порядок в точности такие, как при отправке модели.",
		sectionCount: (n: number) => `${formatNumber(n)} ${plural(n, "раздел", "раздела", "разделов")}`,
		copyPrompt: "Копировать инструкцию",
		toolsInEffect: "Действующие инструменты",
		toolCount: (n: number) => `${formatNumber(n)} ${plural(n, "инструмент", "инструмента", "инструментов")}`,
		renderedNothing: "Разделы, для которых агент сейчас не выводит текст",
		agent: "Агент",
		workingFolder: "Рабочая папка",
		turnLimit: "Лимит ходов",
		instructions: "Инструкции",
		compaction: "Сжатие",
		extensions: "Расширения",
		offered: "Доступны модели",
		callable: "Можно вызвать из скриптов",
		hooks: "Хуки",
		systemEntries: "Системные записи",

		nextRequest: "Контекст следующего запроса",
		contextNote:
			"Размеры оценены по числу символов (около 4 на токен). Число токенов последнего запроса сообщил провайдер.",
		startsAt: "Начало контекста",
		start: "Начало диалога",
		lastRequest: "Последний запрос",
		messages: "Сообщения",
		roleSystem: "Система",
		roleUser: "Пользователь",
		roleAssistant: "Ассистент",
		roleToolResult: "Результаты инструментов",
		tool: "Инструмент",
		size: "Размер",

		tasksNote:
			"Активные задачи Durable в реальном времени: генерация ответа, вызовы инструментов, сжатие контекста и субагенты каждого запуска.",
		noTasks: "Нет активных задач: ничего не выполняется и не ожидает выполнения.",
		state: "Состояние",
		background: "в фоне",
		aborting: "прерывается",
		scheduler: "Планировщик",
		blocked: (reason: string) => `Заблокировано: ${reason}`,
		waitingOn: (tasks: readonly string[]) => `Ожидание ${LIST.format(tasks)}`,
		sleepingUntil: (at: number) => `Сон до ${formatTime(at, CLOCK)}`,

		documents: "Документы",
		record: "Запись о диалоге",
		agentThing: "Объект агента (записи на сервере)",
		entries: "Записи",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
