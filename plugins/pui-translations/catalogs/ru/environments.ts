import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/environments";

export const catalog = {
	namespace: "pi.environments",
	locale: "ru",
	messages: {
		tickRead: "Видеть",
		tickUse: "Использовать",
		tickWork: "Работать здесь",
		machines: "Компьютеры",
		thisDevice: "Это устройство",
		notHere: "Этот компьютер здесь недоступен.",
		noUse: "Здесь вам нельзя использовать этот компьютер.",
		noWork: "Здесь агентам нельзя работать на этом компьютере.",
		folderUnreachable: "Компьютер сейчас недоступен, поэтому проверить папку не удалось.",
		folderMissing: (path: string) => `На этом компьютере нет папки «${path}».`,
		notAFolder: (path: string) => `«${path}» — файл, а не папка.`,
		folderUnreadable: (path: string, why: string) => `Не удалось прочитать папку «${path}»: ${why}`,
		scratchUnmade: (path: string, why: string) => `Не удалось создать временную папку «${path}»: ${why}`,
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
