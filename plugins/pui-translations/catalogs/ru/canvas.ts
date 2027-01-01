import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/canvas";
import { plural } from "./plural.ts";

function items(count: number) {
	return `${formatNumber(count)} ${plural(count, "элемент", "элемента", "элементов")}`;
}

export const catalog = {
	namespace: "pi.canvas",
	locale: "ru",
	messages: {
		kindTitle: "Доска",
		tickRead: "Просматривать",
		tickDraw: "Рисовать",
		tickWipe: "Очищать доску",
		fullItems: (max: number) =>
			`Доска заполнена. На ней помещается максимум ${items(max)}. Сотрите несколько элементов, чтобы добавить новые.`,
		fullPoints: (max: number) =>
			`На доске больше нет места для штрихов. Общий предел — ${formatNumber(max)} ${plural(max, "точка", "точки", "точек")}. Сотрите несколько штрихов, чтобы продолжить рисовать.`,
		fullText: (max: number) =>
			`На доске больше нет места для текста. Общий предел — ${formatNumber(max)} ${plural(max, "символ", "символа", "символов")}. Сократите или сотрите часть надписей.`,
		textTooLong: (max: number) =>
			`В одной надписи может быть максимум ${formatNumber(max)} ${plural(max, "символ", "символа", "символов")}.`,
		notText: "Изменить можно только текст надписи.",
		view: "Доска",
		board: "Доска",
		tools: "Инструменты",
		toolPen: "Перо",
		toolText: "Текст",
		toolEraser: "Ластик",
		colour: "Цвет",
		ink: "Чернила",
		gray: "Серый",
		red: "Красный",
		orange: "Оранжевый",
		yellow: "Жёлтый",
		green: "Зелёный",
		blue: "Синий",
		violet: "Фиолетовый",
		stroke: "Толщина линии",
		thin: "Тонкая",
		medium: "Средняя",
		thick: "Толстая",
		undo: "Отменить",
		redo: "Повторить",
		fit: "Вместить",
		zoomIn: "Увеличить",
		zoomOut: "Уменьшить",
		zoomReset: "Масштаб 100%",
		here: "Сейчас здесь",
		you: (name: string) => `${name} (вы)`,
		agent: "Агент",
		sendToAgent: "Отправить агенту",
		noteLabel: "Заметка для агента",
		noteHint: "На что агенту обратить внимание? (необязательно)",
		send: "Отправить",
		sentRegion: "Видимая область доски",
		sentItems: items,
		follow: (name: string) => `Смотреть глазами пользователя ${name}`,
		stopFollowing: (name: string) => `Перестать следовать за пользователем ${name}`,
		following: (name: string) => `Следуете за пользователем ${name}`,
		cardMade: "Создал доску",
		cardMaking: "Создаёт доску",
		cardViewed: "Просмотрел доску",
		cardViewing: "Просматривает доску",
		cardRead: "Прочитал содержимое доски",
		cardReading: "Читает содержимое доски",
		cardDrew: "Нарисовал на доске",
		cardDrawing: "Рисует на доске",
		cardChanged: "Изменил доску",
		cardChanging: "Изменяет доску",
		cardErased: "Стёр элементы с доски",
		cardErasing: "Стирает элементы с доски",
		cardItems: items,
		cardBoardSteps: (count: number) =>
			`${formatNumber(count)} ${plural(count, "действие", "действия", "действий")} на доске`,
		itemMade: "Создано",
		cardMadeSomething: "Что-то создал",
		clearTitle: "Очистить доску?",
		clearText: "Все элементы с доски будут удалены у всех участников.",
		clearAct: "Очистить",
		empty: "Нарисуйте что-нибудь пером или добавьте текст.",
		viewOnly: "Вы можете только просматривать эту доску, но не рисовать на ней.",
		noSession:
			"Выделенную область можно отправить агенту сессии, к которой относится доска. Эта доска не привязана к сессии.",
		mayNotSend: "Вы не можете отправлять сообщения агенту этой сессии.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
