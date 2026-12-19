import { defineConfig, devices } from '@playwright/test';
import defaults from './playwright.config';

export default defineConfig({
	...defaults,
	workers: 3,
	projects: [
		{ name: 'webkit-desktop', use: { ...devices['Desktop Safari'] } },
		{ name: 'webkit-mobile', use: { ...devices['iPhone 13'] } },
		{ name: 'firefox-desktop', use: { ...devices['Desktop Firefox'] } }
	]
});
