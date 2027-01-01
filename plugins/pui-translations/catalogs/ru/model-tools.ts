import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/model-tools";

export const catalog = {
	namespace: "pi.model-tools",
	locale: "ru",
	messages: {
		kindTitle: "Инструменты моделей",
		hiddenLine: "Отключено: здесь и на всех вложенных уровнях агентам недоступны инструменты моделей.",
		tickRead: "Видеть, какие инструменты включены",
		tickUse: "Использовать включённые инструменты",
		tickEdit: "Включать и отключать инструменты",
		toolsNote: "Агенты используют доступные у ваших провайдеров модели для генерации изображений и классификации.",
		toolClassifiers: "Классифицировать текст и изображения",
		toolClassifiersLine: "Возвращает метку, оценку или ответ «да» либо «нет».",
		toolImages: "Генерировать изображения",
		toolImagesLine: "Сохраняет созданные изображения на компьютере, где запущена сессия.",
		cardClassifying: (model: string) => `Классификация с помощью ${model}`,
		cardClassified: (model: string) => `Выполнил классификацию с помощью ${model}`,
		cardClassifyingNothing: "Классификация",
		cardClassifiedNothing: "Выполнил классификацию",
		cardGenerating: (model: string) => `Генерация изображений с помощью ${model}`,
		cardGenerated: (model: string) => `Создал изображения с помощью ${model}`,
		cardGeneratingNothing: "Генерация изображений",
		cardGeneratedNothing: "Создал изображения",
		itemGenerated: "Создано",
		cardListingImage: "Получение списка моделей для генерации изображений",
		cardListedImage: "Получил список моделей для генерации изображений",
		cardListingClassifier: "Получение списка моделей для классификации",
		cardListedClassifier: "Получил список моделей для классификации",
		cardListingNothing: "Получение списка моделей",
		cardListedNothing: "Получил список моделей",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
