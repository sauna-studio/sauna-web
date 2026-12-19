import { expect, test, type Page } from '@playwright/test';
import { mockPasskeyList, openWithCredentials } from './credentials';

// Isolated UI states with synthetic public fixtures, no authenticator or live API.
const sessionPath = '**/auth/api/auth/session';

test.beforeEach(async ({ page }) => {
	await page.route('**/auth/api/**', async (route) => {
		await route.abort();
		throw new Error('Unexpected auth request outside the public fixtures');
	});
});

test('unsupported browser explains required support without a fallback login', async ({ page }) => {
	await page.addInitScript(() =>
		Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true })
	);
	await page.route(sessionPath, (route) => route.fulfill({ status: 401 }));
	await page.goto('/auth');
	await expect(page.getByText('最新のPasskey対応ブラウザーをご利用ください。')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Passkeyでログイン', exact: true })).toBeDisabled();
});
test('cancelled credential request resets the login control', async ({ page }) => {
	await page.route(sessionPath, (route) => route.fulfill({ status: 401 }));
	await page.route('**/auth/api/auth/passkeys/authentication/options', (route) =>
		route.fulfill({
			json: {
				challengeID: '00000000-0000-4000-8000-000000000001',
				publicKey: { challenge: 'AQ', rpId: 'localhost', userVerification: 'required' }
			}
		})
	);
	const expectActions = await openWithCredentials(page, 'cancel');
	await page.getByRole('button', { name: 'Passkeyでログイン', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText(
		'認証を完了できませんでした。キャンセルした場合は再試行できます。'
	);
	await expect(page.getByRole('button', { name: 'Passkeyでログイン', exact: true })).toBeEnabled();
	await expectActions('get');
});
test('expired session clears memory and prompts sign-in', async ({ page }) => {
	await mockPasskeyList(page, 1);
	await page.route(sessionPath, (route) =>
		route.fulfill({
			json: {
				userID: '00000000-0000-4000-8000-000000000001',
				expiresAtUnixSeconds: 1,
				csrfToken: 'a'.repeat(43)
			}
		})
	);
	await page.goto('/auth');
	await expect(page.getByRole('status')).toHaveText(
		'セッションの有効期限が切れました。再度ログインしてください。'
	);
	await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
});

const accountSession = {
	userID: '00000000-0000-4000-8000-000000000001',
	expiresAtUnixSeconds: 2000000000,
	csrfToken: 'a'.repeat(43)
};
const managementOptions = {
	challengeID: '00000000-0000-4000-8000-000000000002',
	publicKey: { challenge: 'AQ', rpId: 'localhost', userVerification: 'required' }
};
async function managedAccount(page: Page, count: number) {
	await page.route(sessionPath, (route) => route.fulfill({ json: accountSession }));
	await mockPasskeyList(page, count);
}
test('last credential is protected while a spare can be added', async ({ page }) => {
	await managedAccount(page, 1);
	await page.goto('/auth');
	await expect(page.getByTestId('managed-passkeys').getByRole('listitem')).toHaveCount(1);
	await expect(
		page.getByRole('button', { name: 'Passkey 1を失効する', exact: true })
	).toBeDisabled();
	await expect(
		page.getByRole('button', { name: '既存のPasskeyで確認して追加', exact: true })
	).toBeEnabled();
	await expect(page.getByText('一覧は端末数ではありません。', { exact: false })).toBeVisible();
});
test('a selected revocation requires confirmation before asking for another passkey', async ({
	page
}) => {
	await managedAccount(page, 2);
	let requests = 0;
	await page.route('**/auth/api/auth/passkeys/revocation/options', (route) => {
		requests += 1;
		return route.fulfill({ json: managementOptions });
	});
	const expectActions = await openWithCredentials(page, 'cancel');
	await page.getByRole('button', { name: 'Passkey 1を失効する', exact: true }).click();
	await expect(
		page.getByText('Passkey 1を失効します。別の登録済みPasskeyで確認してください。')
	).toBeVisible();
	expect(requests).toBe(0);
	await page.getByRole('button', { name: '別のPasskeyで確認して失効', exact: true }).click();
	await expect(page.getByTestId('credential-message')).toContainText(
		'最初から確認し直してください。'
	);
	expect(requests).toBe(1);
	await expectActions('get');
});
test('addition waits for a separate creation action then requires login again', async ({
	page
}) => {
	await managedAccount(page, 1);
	await page.route('**/auth/api/auth/passkeys/addition/authorization/options', (route) =>
		route.fulfill({ json: managementOptions })
	);
	const submissions: string[] = [];
	await page.route('**/auth/api/auth/passkeys/addition/authorization/finish', (route) => {
		submissions.push('authorize');
		return route.fulfill({ json: managementOptions });
	});
	await page.route('**/auth/api/auth/passkeys/addition/finish', (route) => {
		submissions.push('register');
		return route.fulfill({ status: 204 });
	});
	const expectActions = await openWithCredentials(page, 'add');
	await page.getByRole('button', { name: '既存のPasskeyで確認して追加', exact: true }).click();
	await expect(
		page.getByText('確認できました。新しく使うPasskeyを登録してください。')
	).toBeVisible();
	await expectActions('get');
	expect(submissions).toEqual(['authorize']);
	await page.getByRole('button', { name: '新しいPasskeyを登録', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText(
		'Passkeyを変更しました。すべてのセッションからログアウトしました。再度ログインしてください。'
	);
	await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
	await expectActions('get create');
	expect(submissions).toEqual(['authorize', 'register']);
});

test('leaving credential management aborts the pending prompt without submitting a proof', async ({
	page
}) => {
	await managedAccount(page, 1);
	await page.route('**/auth/api/auth/passkeys/addition/authorization/options', (route) =>
		route.fulfill({ json: managementOptions })
	);
	let proofs = 0;
	await page.route('**/auth/api/auth/passkeys/addition/authorization/finish', (route) => {
		proofs += 1;
		return route.fulfill({ json: managementOptions });
	});
	const expectActions = await openWithCredentials(page, 'pending');
	await page.getByRole('button', { name: '既存のPasskeyで確認して追加', exact: true }).click();
	await expectActions('get');
	await page.getByRole('link', { name: 'ホームに戻る', exact: true }).click();
	await expect(page).toHaveURL('/');
	await expectActions('get abort');
	expect(proofs).toBe(0);
});

test('a changed session clears cached account state after a failed management operation', async ({
	page
}) => {
	await managedAccount(page, 1);
	let reads = 0;
	await page.route(sessionPath, (route) =>
		route.fulfill({
			json: {
				...accountSession,
				csrfToken: reads++ === 0 ? accountSession.csrfToken : 'b'.repeat(43)
			}
		})
	);
	await page.route('**/auth/api/auth/passkeys/addition/authorization/options', (route) =>
		route.fulfill({ json: managementOptions })
	);
	const expectActions = await openWithCredentials(page, 'cancel');
	await page.getByRole('button', { name: '既存のPasskeyで確認して追加', exact: true }).click();
	await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
	await expect(page.getByRole('status')).toHaveText(
		'セッションが失効または変更されました。再度ログインしてください。'
	);
	await expect(page.getByTestId('managed-passkeys')).toHaveCount(0);
	await expectActions('get');
});
