import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/control";
import { plural } from "./plural.ts";

function times(count: number): string {
	return count === 1 ? "" : ` ${formatNumber(count)} ${plural(count, "раз", "раза", "раз")}`;
}

function plugins(count: number): string {
	return `${formatNumber(count)} ${plural(count, "плагин", "плагина", "плагинов")}`;
}

export const catalog = {
	namespace: "pi.control",
	locale: "ru",
	messages: {
		noWork:
			"Чтобы применять изменения, перезапускать сервер, включать и выключать плагины и менять их источники, агентам этой сессии нужно право «Работать здесь» для компьютера «Это устройство».",
		notStartable: (problems: string) =>
			`Перезапуск отменён: с текущей версией кода сервер не запустится. Он продолжает работать. ${problems}`,
		policyRefuses: (problems: string) =>
			`Перезапуск отменён: ошибка в политике устройства помешает запуску сервера. Он продолжает работать.\n${problems}`,
		cardApplying: "Применяет изменения в плагинах",
		cardApplied: "Применил изменения в плагинах",
		cardApplyFailed: "Не удалось применить изменения",
		cardApplies: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Применил" : "применил"} изменения в плагинах${times(count)}`,
		cardRestarting: "Перезапускает сервер",
		cardRestarted: "Перезапустил сервер",
		cardRestartFailed: "Не удалось перезапустить сервер",
		cardRestarts: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Перезапустил" : "перезапустил"} сервер${times(count)}`,
		cardConfigReading: "Читает конфигурацию",
		cardConfigRead: "Прочитал конфигурацию",
		cardConfigFailed: "Не удалось прочитать конфигурацию",
		cardConfigReads: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Прочитал" : "прочитал"} конфигурацию${times(count)}`,
		cardListing: "Получает список плагинов",
		cardListed: "Получил список плагинов",
		cardListFailed: "Не удалось получить список плагинов",
		cardLists: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Получил" : "получил"} список плагинов${times(count)}`,
		cardErrorsReading: "Читает ошибки страницы",
		cardErrorsRead: "Прочитал ошибки страницы",
		cardErrorsFailed: "Не удалось прочитать ошибки страницы",
		cardErrorsReads: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Прочитал" : "прочитал"} ошибки страницы${times(count)}`,
		cardTurningOn: (plugin: string) => `Включает ${plugin}`,
		cardTurningOnMany: (count: number) => `Включает ${plugins(count)}`,
		cardTurningOff: (plugin: string) => `Выключает ${plugin}`,
		cardTurningOffMany: (count: number) => `Выключает ${plugins(count)}`,
		cardTurnedOn: (plugin: string) => `Включил ${plugin}`,
		cardTurnedOnMany: (count: number) => `Включил ${plugins(count)}`,
		cardTurnedOff: (plugin: string) => `Выключил ${plugin}`,
		cardTurnedOffMany: (count: number) => `Выключил ${plugins(count)}`,
		cardSwitching: "Переключает плагины",
		cardSwitched: "Переключил плагины",
		cardSwitchFailed: "Не удалось переключить плагины",
		cardSwitches: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Переключил" : "переключил"} плагины${times(count)}`,
		cardSourcesReading: "Читает список источников плагинов",
		cardSourcesRead: "Прочитал список источников плагинов",
		cardSourcesFailed: "Не удалось прочитать список источников плагинов",
		cardSourcesReads: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Прочитал" : "прочитал"} список источников плагинов${times(count)}`,
		cardChecking: "Проверяет наличие обновлений плагинов",
		cardChecked: "Проверил наличие обновлений плагинов",
		cardCheckFailed: "Не удалось проверить наличие обновлений плагинов",
		cardChecks: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Проверил" : "проверил"} наличие обновлений плагинов${times(count)}`,
		cardInstalling: "Устанавливает плагин",
		cardInstalled: "Установил плагин",
		cardInstallFailed: "Не удалось установить плагин",
		cardInstalls: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Установил" : "установил"} ${count === 1 ? "плагин" : "плагины"}${times(count)}`,
		cardRemoving: "Удаляет источник плагинов",
		cardRemoved: "Удалил источник плагинов",
		cardRemoveFailed: "Не удалось удалить источник плагинов",
		cardRemovals: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Удалил" : "удалил"} ${count === 1 ? "источник" : "источники"} плагинов${times(count)}`,
		cardUpdating: "Обновляет плагины",
		cardUpdated: "Обновил плагины",
		cardUpdateFailed: "Не удалось обновить плагины",
		cardUpdates: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Обновил" : "обновил"} плагины${times(count)}`,
		cardRetrying: "Повторяет установку из источника плагинов",
		cardRetried: "Повторил установку из источника плагинов",
		cardRetryFailed: "Повторная попытка не удалась",
		cardRetries: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Повторил" : "повторил"} установку из ${count === 1 ? "источника" : "источников"} плагинов${times(count)}`,
		cardInstallingSource: (source: string) => `Устанавливает ${source}`,
		cardInstalledSource: (source: string) => `Установил ${source}`,
		cardRemovingSource: (source: string) => `Удаляет ${source}`,
		cardRemovedSource: (source: string) => `Удалил ${source}`,
		cardUpdatingSource: (source: string) => `Обновляет ${source}`,
		cardUpdatedSource: (source: string) => `Обновил ${source}`,
		cardRetryingSource: (source: string) => `Повторяет установку: ${source}`,
		cardRetriedSource: (source: string) => `Повторил установку: ${source}`,
		cardMaking: "Создаёт новый плагин",
		cardMade: "Создал новый плагин",
		cardMakeFailed: "Не удалось создать плагин",
		cardMakes: (count: number, place: "first" | "later") => {
			const action = place === "first" ? "Создал" : "создал";
			if (count === 1) return `${action} новый плагин`;
			return `${action} ${formatNumber(count)} ${plural(count, "новый плагин", "новых плагина", "новых плагинов")}`;
		},
		itemPluginChanges: "Изменения в плагинах",
		itemServer: "Сервер",
		itemApplied: "Применены",
		itemRestarted: "Перезапущен",
		itemOn: "Включено",
		itemOff: "Выключено",
		itemInstalled: "Установлено",
		itemRemoved: "Удалено",
		itemUpdated: "Обновлено",
		itemRetried: "Повторная попытка",
		itemAllSources: "Все источники плагинов",
		itemSource: "Источник плагинов",
		itemWorking: "В работе",
		itemFailed: "Ошибка",
		itemPlugins: "Плагины",
		itemOpenPlugins: "Открыть «Плагины»",
		toolsTitle: "Инструменты управления плагинами",
		toolsNote:
			"Агенты могут менять набор плагинов, запущенных в этом Pi. Для этого им нужно право «Работать здесь» для компьютера «Это устройство».",
		toolsHidden: "Отключено: здесь и на всех уровнях ниже агентам недоступны инструменты управления плагинами.",
		groupRuntime: "Сервер и диагностика",
		groupPlugins: "Установленные плагины",
		groupSources: "Источники и обновления",
		toolApply: "Применить изменения плагинов",
		toolApplyLine: "Загружает изменённые плагины на сервере и во всех сессиях.",
		toolRestart: "Перезапустить сервер",
		toolRestartLine: "Ненадолго приостанавливает работу во всех сессиях.",
		toolConfig: "Прочитать конфигурацию",
		toolErrors: "Прочитать ошибки страницы",
		toolErrorsLine: "Показывает в том числе, кто сообщил о каждой ошибке.",
		toolList: "Показать список плагинов",
		toolSwitch: "Включать и выключать плагины",
		toolSources: "Показать источники плагинов",
		toolCheckUpdates: "Проверить наличие обновлений",
		toolInstall: "Установить плагины",
		toolInstallLine: "Их серверный код получает полный доступ к Pi.",
		toolRemove: "Удалить источники плагинов",
		toolRemoveLine: "Останавливает плагины, но сохраняет их данные.",
		toolUpdate: "Обновить плагины",
		toolRetry: "Повторить неудачную установку",
		toolNew: "Создать плагин",
		toolNewLine: "В новой папке на компьютере, где работает сервер.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
