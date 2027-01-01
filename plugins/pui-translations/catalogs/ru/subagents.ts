import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/subagents";
import { plural } from "./plural.ts";

const COUNTS = new Intl.ListFormat("ru", { type: "unit" });
const PADDED: Intl.NumberFormatOptions = { minimumIntegerDigits: 2 };

export const catalog = {
	namespace: "pi.subagents",
	locale: "ru",
	messages: {
		kindTitle: "Инструменты для субагентов",
		hiddenLine:
			"Отключено: здесь и на всех вложенных уровнях агенты не могут запускать субагентов. Уже отправленные сообщения будут доставлены.",
		tickRead: "Видеть, какие функции включены",
		tickUse: "Запускать субагентов и писать им",
		tickEdit: "Включать и отключать функции",
		toolsNote: "Агенты поручают субагентам части задачи и получают их отчёты.",
		switchLabel: "Запускать субагентов и писать им",
		listTitle: "Субагенты",
		runningCount: (count: number) => `В работе: ${formatNumber(count)}`,
		failedCount: (count: number) => `С ошибкой: ${formatNumber(count)}`,
		allCount: (count: number) => formatNumber(count),
		summaryLabel: (title: string, counts: readonly string[]) => `${title}: ${COUNTS.format(counts)}`,
		filter: "Фильтр по имени",
		groupFailed: "С ошибкой",
		failedOther: "Завершил работу без ответа",
		groupRunning: "В работе",
		groupDone: "Завершены",
		archiveDone: "Переместить всех в архив",
		archived: "В архиве",
		noArchived: "В архиве нет субагентов",
		forked: "Ответвление основного диалога",
		working: "Работает",
		elapsed: (seconds: number) =>
			seconds < 60
				? `${formatNumber(seconds)} с`
				: seconds < 3600
					? `${formatNumber(Math.floor(seconds / 60))} мин ${formatNumber(seconds % 60, PADDED)} с`
					: `${formatNumber(Math.floor(seconds / 3600))} ч ${formatNumber(Math.floor(seconds / 60) % 60, PADDED)} мин`,
		archiveOne: (name: string) => `Переместить «${name}» в архив`,
		tabTitle: "Субагент",
		restoreOne: (name: string) => `Восстановить «${name}»`,
		unavailable: "Недоступно",
		openSubagent: "Открыть субагента…",
		spawned: (name: string) => `Запустил субагента «${name}»`,
		spawnedUnnamed: "Запустил субагента",
		spawning: (name: string) => `Запуск субагента «${name}»`,
		spawningUnnamed: "Запуск субагента",
		itemStarted: "Запущен",
		calls: (count: number, place: "first" | "later") =>
			count === 1
				? `${place === "first" ? "Вызвал" : "вызвал"} субагента`
				: `${place === "first" ? "Вызвал" : "вызвал"} субагентов ${formatNumber(count)} ${plural(count, "раз", "раза", "раз")}`,
		messaged: (name: string) => `Написал субагенту «${name}»`,
		messagedUnnamed: "Написал субагенту",
		readAnswer: (name: string) => `Прочитал ответ субагента «${name}»`,
		readAnswerUnnamed: "Прочитал ответ субагента",
		updated: (name: string) => `Обновил субагента «${name}»`,
		updatedUnnamed: "Обновил субагента",
		stoppedAgent: (name: string) => `Остановил субагента «${name}»`,
		stoppedUnnamed: "Остановил субагента",
		archivedAgent: (name: string) => `Переместил субагента «${name}» в архив`,
		archivedUnnamed: "Переместил субагента в архив",
		called: "Вызов субагента",
		listed: "Получил список субагентов",
		openAgent: (name: string) => `Открыть диалог субагента «${name}»`,
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
