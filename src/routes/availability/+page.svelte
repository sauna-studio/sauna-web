<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { Waves, Search, Moon, Sun, Tent, Flame, Info, CalendarDays } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { kinds } from '#lib/forms/availability.js';
	import { BookingCart } from '#lib/booking/controller.svelte.js';
	import AddItem from '#lib/booking/add-item.svelte';
	import CartPanel from '#lib/booking/cart-panel.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const booking = new BookingCart();
	onMount(() => booking.mount());
	let dark = $state(false);
	let ready = $state(false);
	const statuses = {
		available: '空きあり',
		closed: '休業・受付時間外',
		sold_out: '満席',
		party_too_large: '定員超過'
	};
	const units = { shared_sauna: '席', private_sauna: '室', day_tent: '張', overnight_tent: '張' };
	let values = $derived(data.values);
	let issue = $derived(data.issue);
	let result = $derived(data.result);
	let overnight = $derived(values.kind === 'overnight_tent');
	function range(min: number, max: number, unit: string) {
		return (min === max ? String(min) : min + '〜' + max) + unit;
	}
	function validation(field: string) {
		return issue?.field === field
			? ({ 'aria-invalid': true, 'aria-describedby': 'input-error' } as const)
			: {};
	}
	onMount(() => {
		ready = true;
		if (document.activeElement !== document.body) return;
		if (issue) document.getElementById(issue.field)?.focus();
		else if (data.submitted) document.getElementById('results')?.focus();
	});
</script>

<svelte:head>
	<title>空き状況を調べる | Sauna Studio</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class:dark class="app-shell min-h-screen bg-background text-foreground">
	<a class="skip-link" href="#main">本文へ移動</a>
	<header class="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-10">
		<a
			class="flex items-center gap-2 text-lg font-semibold tracking-tight"
			href={resolve('/')}
			aria-label="Sauna Studio ホーム"
		>
			<Waves aria-hidden="true" class="size-6 text-primary" /> Sauna Studio
		</a>
		{#if ready}
			<div class="flex items-center gap-3">
				{#if booking.cart}
					<a href="#cart" class="flex min-h-11 items-center gap-1 text-sm font-semibold">
						カート ({booking.cart.items.length})
					</a>
				{/if}
				<Button
					variant="outline"
					size="icon"
					class="size-12"
					aria-label={dark ? 'ライトテーマに切り替え' : 'ダークテーマに切り替え'}
					onclick={() => (dark = !dark)}
				>
					{#if dark}<Sun aria-hidden="true" />{:else}<Moon aria-hidden="true" />{/if}
				</Button>
			</div>
		{/if}
	</header>
	<main id="main" class="mx-auto max-w-6xl px-5 pt-5 pb-16 sm:px-10 sm:pt-10">
		<h1 class="text-3xl font-semibold tracking-tight sm:text-4xl">空き状況を調べる</h1>
		<p class="mt-3 text-sm leading-7 text-muted-foreground">
			ご希望の日時と人数で、サウナやテントの空きを確認できます。
		</p>
		<div class="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-12">
			<search class="min-w-0 rounded-3xl border border-border bg-secondary/60 p-4 sm:p-6">
				<!-- Validate the selected kind on the server. A partial date in a hidden checkout field blocks native submission. -->
				<!-- Defaults preserve edits made to the server-rendered form before hydration. -->
				<form
					novalidate
					method="GET"
					action={resolve('/availability')}
					data-sveltekit-reload
					class="grid min-w-0 gap-5"
				>
					{#if issue}
						<p
							class="rounded-xl border border-primary bg-background p-3 text-sm font-semibold"
							id="input-error"
							role="alert"
						>
							{issue.message}
						</p>
					{/if}
					<div>
						<label for="facilityID">施設ID</label>
						<input
							id="facilityID"
							name="facilityID"
							type="text"
							defaultValue={values.facilityID}
							maxlength="36"
							required
							autocomplete="off"
							autocapitalize="none"
							spellcheck="false"
							aria-invalid={issue?.field === 'facilityID' || undefined}
							aria-describedby={issue?.field === 'facilityID'
								? 'facility-help input-error'
								: 'facility-help'}
						/>
						<p id="facility-help" class="mt-2 text-xs leading-5 text-muted-foreground">
							施設の案内にあるIDを入力するか、施設からのリンクを開いてください。
						</p>
					</div>
					<fieldset id="kind" tabindex="-1" {...validation('kind')}>
						<legend>ご利用の種類</legend>
						<div class="grid grid-cols-2 gap-2">
							{#each Object.entries(kinds) as [key, label] (key)}
								<label class="choice">
									<input
										type="radio"
										name="kind"
										value={key}
										defaultChecked={values.kind === key}
										required
									/>
									{label}
								</label>
							{/each}
						</div>
					</fieldset>
					<div class="grid min-w-0 grid-cols-2 gap-3">
						<div class="col-span-2 flex items-center gap-2 text-sm font-semibold">
							<CalendarDays aria-hidden="true" class="size-4" />ご利用日時（日本時間）
						</div>
						<div>
							<label for="date">利用日</label>
							<input
								id="date"
								name="date"
								defaultValue={values.date}
								type="date"
								min={data.minDate}
								max="9999-12-31"
								required
								{...validation('date')}
							/>
						</div>
						<div>
							<label for="start">開始時刻</label>
							<input
								id="start"
								name="start"
								defaultValue={values.start}
								type="time"
								step="60"
								required
								{...validation('start')}
							/>
						</div>
						<div class="departure">
							<label for="endDate">出発日（宿泊必須）</label>
							<input
								id="endDate"
								name="endDate"
								defaultValue={values.endDate}
								type="date"
								{...validation('endDate')}
							/>
						</div>
						<div>
							<label for="end">終了時刻</label>
							<input
								id="end"
								name="end"
								defaultValue={values.end}
								type="time"
								step="60"
								required
								{...validation('end')}
							/>
						</div>
						<div>
							<label for="people">人数</label>
							<input
								id="people"
								name="people"
								type="number"
								defaultValue={values.people}
								min="1"
								max="2147483647"
								step="1"
								inputmode="numeric"
								required
								{...validation('people')}
							/>
						</div>
						<p class="day-note col-span-2 text-xs leading-5 text-muted-foreground">
							日帰りで終了時刻を 00:00 にすると、翌日の午前0時までの利用になります。
						</p>
					</div>
					<Button type="submit" class="min-h-12 w-full rounded-xl text-base font-semibold">
						<Search aria-hidden="true" /> 空き状況を検索
					</Button>
				</form>
			</search>
			<div class="min-w-0">
				<section
					class="min-w-0 scroll-mt-6 rounded-xl"
					id="results"
					aria-labelledby="result-title"
					tabindex="-1"
				>
					<h2 class="text-xl font-semibold" id="result-title">検索結果</h2>
					{#if data.submitted}
						<p class="mt-3 text-sm leading-6 text-muted-foreground">
							{kinds[values.kind]} · {values.people}名<br />{values.date}
							{values.start} 〜 {overnight ? values.endDate : values.end === '00:00' ? '翌日' : ''}
							{values.end}（日本時間）
						</p>
						<p class="mt-2 text-sm" role="status">
							{#if !result}検索できませんでした。時間をおいて、もう一度お試しください。
							{:else if !result.items.length}公開中の商品がありません。施設IDやご利用の種類を確認してください。
							{:else}{result.truncated ? '先頭の' : ''}{result.items
									.length}件の商品を表示しています。{/if}
						</p>
						{#if result}
							<ul class="mt-5 grid gap-3">
								{#each result.items as { product, availability } (product.id)}
									<li class="rounded-2xl border border-border bg-card p-5">
										<div class="flex flex-wrap items-center justify-between gap-3">
											<h3
												class="flex min-w-0 items-center gap-2 text-lg font-semibold wrap-anywhere"
											>
												{#if product.kind.endsWith('tent')}<Tent
														class="size-5 shrink-0 text-primary"
														aria-hidden="true"
													/>{:else}<Flame
														class="size-5 shrink-0 text-primary"
														aria-hidden="true"
													/>{/if}
												{product.name}
											</h3>
											<span
												class={[
													'rounded-full px-3 py-1 text-sm font-semibold',
													availability?.status === 'available'
														? 'bg-primary text-primary-foreground'
														: 'bg-secondary'
												]}
											>
												{availability ? statuses[availability.status] : '取得できません'}
											</span>
										</div>
										<p class="mt-4 text-sm leading-6 text-muted-foreground">
											定員 {product.capacity}名 · 利用時間 {range(
												product.minimumDurationMinutes,
												product.maximumDurationMinutes,
												'分'
											)}
											{#if overnight}
												· {range(product.minimumNights, product.maximumNights, '泊')}{/if}
										</p>
										{#if availability}
											<p class="mt-3 text-lg font-semibold">
												残り {availability.remaining}{units[product.kind]}
											</p>
											{#if availability.status === 'closed'}<p class="mt-2 text-sm">
													営業日や時間枠、利用条件をご確認ください。
												</p>
											{:else if availability.status === 'sold_out' && availability.remaining > 0}<p
													class="mt-2 text-sm"
												>
													ご希望の人数分の空きがありません。
												</p>{/if}
										{:else}<p class="mt-3 text-sm">時間をおいて、もう一度検索してください。</p>{/if}
										{#if ready && availability?.status === 'available' && data.query}
											<AddItem
												{booking}
												{product}
												search={data.query}
												remaining={availability.remaining}
											/>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
					{:else}
						<div class="my-5 rounded-2xl bg-secondary/60 px-5 py-10 text-center">
							<Waves
								class="mx-auto mb-5 size-12 text-primary"
								strokeWidth={1.2}
								aria-hidden="true"
							/>
							<p class="text-sm leading-7">
								検索すると、商品ごとの定員と利用時間、<br
								/>指定した時間を通して使える残数がわかります。
							</p>
						</div>
					{/if}
					<p class="mt-6 flex items-start gap-2 text-sm leading-6 text-muted-foreground">
						<Info
							class="mt-1 size-4 shrink-0"
							aria-hidden="true"
						/>検索した時点の空き状況です。検索だけでは予約や仮押さえはできません。
					</p>
				</section>
				{#if ready}<CartPanel {booking} />{/if}
			</div>
		</div>
	</main>
</div>

<style>
	.app-shell.dark {
		color-scheme: dark;
	}
	form > *,
	form div {
		min-width: 0;
	}
	label,
	legend {
		display: block;
		margin-bottom: 0.45rem;
		font-size: 0.875rem;
		font-weight: 600;
	}
	input:not([type='radio']) {
		width: 100%;
		min-width: 0;
		min-height: 3rem;
		background: var(--background);
		padding: 0.5rem;
		font-size: 1rem;
		border: 1px solid var(--input);
		border-radius: 0.7rem;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		cursor: pointer;
		padding: 0.45rem;
		margin: 0;
		min-height: 3rem;
		border: 1px solid var(--input);
		border-radius: 0.7rem;
	}
	.choice:has(:checked) {
		background: var(--background);
		border-color: var(--primary);
	}
	input[type='radio'] {
		accent-color: var(--primary);
		flex-shrink: 0;
		width: 1rem;
		height: 1rem;
	}
	form:not(:has([value='overnight_tent']:checked)) .departure,
	form:has([value='overnight_tent']:checked) .day-note {
		display: none;
	}
	input:user-invalid,
	input[aria-invalid='true'] {
		border-color: var(--primary);
		outline: 1px solid var(--primary);
	}
	:focus-visible {
		outline: 3px solid var(--foreground);
		outline-offset: 3px;
	}
	@media (max-width: 420px) {
		.choice {
			font-size: 0.8rem;
			gap: 0.25rem;
		}
		input:not([type='radio']) {
			padding-inline: 0.25rem;
		}
	}
</style>
