import { expect, type Page } from '@playwright/test';

export async function mockPasskeyList(page: Page, count: number) {
	await page.route('**/auth/api/auth/passkeys', (route) =>
		route.fulfill({
			json: {
				credentials: Array.from({ length: count }, (_, index) => ({
					credentialID: index === 0 ? 'AQ' : 'Ag',
					createdAtUnixSeconds: 100,
					isCurrentSessionCredential: index === 0
				}))
			}
		})
	);
}

type Scenario = 'cancel' | 'add' | 'pending';

export async function openWithCredentials(page: Page, scenario: Scenario) {
	await page.addInitScript((mode: Scenario) => {
		class SyntheticCredential {
			static parseCreationOptionsFromJSON(value: unknown) {
				return value;
			}
			static parseRequestOptionsFromJSON(value: unknown) {
				return value;
			}
			toJSON() {
				return { id: 'public-ui-fixture', type: 'public-key' };
			}
		}
		if (mode === 'add') {
			Object.defineProperty(window, 'PublicKeyCredential', { value: SyntheticCredential });
		}

		const actions: string[] = [];
		function record(action: 'get' | 'create' | 'abort') {
			actions.push(action);
			document.documentElement.dataset.credentialActions = actions.join(' ');
		}
		// WebKit can discard method overrides on the object returned by the native getter.
		const credentials = Object.freeze({
			async get(options: CredentialRequestOptions) {
				record('get');
				if (mode === 'add') return new SyntheticCredential();
				if (mode === 'cancel') throw new DOMException('cancelled', 'NotAllowedError');
				return new Promise<never>((_, reject) => {
					options.signal?.addEventListener(
						'abort',
						() => {
							record('abort');
							reject(new DOMException('aborted', 'AbortError'));
						},
						{ once: true }
					);
				});
			},
			async create() {
				record('create');
				if (mode !== 'add') throw new Error('Unexpected credential creation');
				return new SyntheticCredential();
			}
		});
		Object.defineProperty(navigator, 'credentials', { value: credentials });
	}, scenario);
	await page.goto('/auth');
	expect(
		await page.evaluate(() => {
			const own = Object.getOwnPropertyDescriptor(navigator, 'credentials');
			return (
				own?.configurable === false &&
				own.value === navigator.credentials &&
				Object.isFrozen(own.value)
			);
		})
	).toBe(true);
	return (sequence: string) =>
		expect(page.locator('html')).toHaveAttribute('data-credential-actions', sequence);
}
