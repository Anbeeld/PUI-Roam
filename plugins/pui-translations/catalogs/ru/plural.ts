const rules = new Intl.PluralRules("ru");

/** Формы для одного, двух и пяти: «диалог», «диалога», «диалогов». */
export function plural(n: number, one: string, few: string, many: string): string {
	switch (rules.select(n)) {
		case "one":
			return one;
		case "few":
			return few;
		case "many":
			return many;
		default:
			return few;
	}
}
