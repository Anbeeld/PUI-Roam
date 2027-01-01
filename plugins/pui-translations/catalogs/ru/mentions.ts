import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/mentions";

export const catalog = {
	namespace: "pi.mentions",
	locale: "ru",
	messages: {
		peopleAndAgents: "Пользователи и агенты",
		thingsHere: "Объекты здесь",
		thingFrom: (kind: string, place: string) => `${kind} · из «${place}»`,
		partyPerson: "пользователь",
		partyAgent: "агент",
		mentionedPerson: (name: string) => `${name} · пользователь`,
		mentionedAgent: (name: string) => `${name} · агент`,
		workspaces: "Рабочие пространства",
		workspaceMention: "рабочее пространство",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
