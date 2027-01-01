import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/tools";
import { plural } from "./plural.ts";

function files(count: number) {
	return count === 1 ? "файл" : `${formatNumber(count)} ${plural(count, "файл", "файла", "файлов")}`;
}

function lines(count: number) {
	return `${formatNumber(count)} ${plural(count, "строка", "строки", "строк")}`;
}

export const catalog = {
	namespace: "pi.tools",
	locale: "ru",
	messages: {
		kindTitle: "Инструменты разработки",
		hiddenLine: "Отключено: здесь и на всех вложенных уровнях агентам недоступны инструменты разработки.",
		tickRead: "Смотреть, какие инструменты включены и какие у них ограничения",
		tickUse: "Использовать включённые инструменты",
		tickEdit: "Включать и отключать инструменты, менять их ограничения",
		toolsNote:
			"Агенты читают, записывают и редактируют файлы, а также выполняют команды на компьютере, где запущена их сессия.",
		toolRead: "Читать файлы",
		toolWrite: "Записывать файлы",
		toolEdit: "Редактировать файлы",
		toolBash: "Выполнять команды",
		toolBashLine: "Команды тоже могут изменять файлы.",
		outputLimits: "Ограничения вывода",
		maxLines: "Число строк",
		maxBytes: "Размер",
		limitsNote:
			"Эти ограничения действуют при чтении файлов и выполнении команд. Для команд показываются последние строки, а полный вывод сохраняется в файл.",
		lines,
		kilobytes: (count: number) => `${formatNumber(count)} КБ`,
		cardRunning: (command: string) => `Выполняет ${command}`,
		cardRan: (command: string) => `Выполнил ${command}`,
		cardSearching: (command: string) => `Ищет: ${command}`,
		cardSearched: (command: string) => `Выполнил поиск: ${command}`,
		cardReading: (file: string) => `Читает ${file}`,
		cardRead: (file: string) => `Прочитал ${file}`,
		cardWriting: (file: string) => `Записывает ${file}`,
		cardWrote: (file: string) => `Записал ${file}`,
		cardEditing: (file: string) => `Редактирует ${file}`,
		cardEdited: (file: string) => `Отредактировал ${file}`,
		cardReadingNothing: "Читает файл",
		cardReadNothing: "Прочитал файл",
		cardWritingNothing: "Записывает файл",
		cardWroteNothing: "Записал файл",
		cardEditingNothing: "Редактирует файл",
		cardEditedNothing: "Отредактировал файл",
		ranCommands: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Выполнил" : "выполнил"} ${count === 1 ? "команду" : `${formatNumber(count)} ${plural(count, "команду", "команды", "команд")}`}`,
		readFiles: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Прочитал" : "прочитал"} ${files(count)}`,
		wroteFiles: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Записал" : "записал"} ${files(count)}`,
		editedFiles: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Отредактировал" : "отредактировал"} ${files(count)}`,
		readLines: (from: number, to: number) => `Строки ${from}–${to}`,
		readFrom: (from: number) => `Со строки ${from}`,
		exitCode: (code: number) => `код выхода ${code}`,
		timedOut: "время ожидания истекло",
		cardAborted: "прервано",
		terminal: "Терминал",
		changes: "Изменения",
		content: "Содержимое",
		error: "Ошибка",
		copy: "Копировать",
		openLine: (line: number) => `Открыть строку ${formatNumber(line)}`,
		showAllLines: (count: number) => (count === 1 ? "Показать всё" : `Показать все строки (${formatNumber(count)})`),
		showFirstLines: (count: number) => `Показать начало (${lines(count)})`,
		showLastLines: (count: number) => `Показать конец (${lines(count)})`,
		fullOutput: (path: string) => `Полный вывод в файле ${path}`,
		noSuchFile: (path: string) => `Файл не найден: ${path}`,
		noPermission: (path: string) => `Нет прав доступа: ${path}`,
		isFolder: (path: string) => `Это папка, а не файл: ${path}`,
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
