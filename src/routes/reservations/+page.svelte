<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { navigating } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		Waves,
		ChevronRight,
		CalendarDays,
		ArrowLeft,
		LockKeyhole,
		ArrowRight
	} from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Reservations } from '#lib/booking/reservations.svelte.js';
	import { displayTime, money, interval } from '#lib/booking/cart.js';
	import type { Summary } from '#lib/booking/client.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const history = new Reservations();
	// The old page stays interactive while the next route is loading.
	beforeNavigate(() => history.reset());
	let ready = $state(false);
	onMount(() => {
		history.facility = data.facilityID;
		ready = true;
		return history.mount();
	});
	let detail = $derived(history.detail);
	let selected = $derived(detail?.reservation);
	function statusLabel(item: Summary) {
		if (item.status === 'cancelled') return '取消済み';
		return item.status === 'expired' || history.now >= Date.parse(item.expiresAt)
			? '期限切れ'
			: '支払い待ち';
	}
	async function show(action: Parameters<Reservations['run']>[0]) {
		if (navigating.to) return;
		await history.run(action);
		await tick();
		if (action.type === 'cancel' && document.activeElement !== document.body) return;
		if (!document.hidden) document.getElementById(history.notice ? 'notice' : 'results')?.focus();
	}
	async function setConfirmation(target: Summary | null) {
		history.confirming = target;
		await tick();
		if (!document.hidden)
			document.getElementById(target ? 'keep-booking' : 'cancel-booking')?.focus();
	}
	async function back() {
		history.detail = null;
		history.confirming = null;
		history.notice = '';
		await tick();
		document.getElementById('results')?.focus();
	}
</script>

<svelte:head>
	<title>決済前の予約 | Sauna Studio</title><meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>
<div class="booking-page min-h-screen bg-background text-foreground">
	<a class="skip-link" href="#main">本文へ移動</a>
	<header
		class="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-5 py-5 sm:px-10"
	>
		<a
			class="flex min-h-11 items-center gap-2 text-lg font-semibold tracking-tight"
			href={resolve('/')}
		>
			<Waves class="size-6 text-primary" aria-hidden="true" />Sauna Studio
		</a>
		<a
			class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-4"
			href={resolve('/availability')}
		>
			空き状況を調べる
		</a>
	</header>
	<main id="main" class="mx-auto max-w-4xl px-5 pt-6 pb-20 sm:px-10">
		<div class="mb-7">
			<h1 class="text-3xl font-semibold tracking-tight">決済前の予約</h1>
			<p class="mt-3 text-sm leading-6 text-muted-foreground">
				ログイン中のご本人が作成した予約を施設ごとに確認できます。仮押さえのみのものや、決済手続きを開始した予約は表示されません。
			</p>
			<p class="mt-3 border-l-2 border-primary pl-3 text-sm leading-6">
				<strong>Stripe から戻った方へ</strong><br />
				決済や予約の確定状況はこの画面には表示されません。予約が一覧にない場合は施設にご確認ください。
			</p>
		</div>
		<form
			class="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-5"
			onsubmit={(event) => {
				event.preventDefault();
				void show({ type: 'list' });
			}}
		>
			<label class="grid min-w-0 grow basis-72 gap-2 text-sm font-semibold">
				施設ID
				<input
					class="min-h-12 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base font-normal placeholder:text-muted-foreground"
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					placeholder="施設から案内されたID"
					value={history.facility}
					oninput={(event) => {
						history.reset();
						history.facility = event.currentTarget.value;
					}}
					maxlength="64"
					required
				/>
			</label>
			<Button
				disabled={!ready || history.busy || !!navigating.to}
				type="submit"
				class="min-h-12 grow rounded-xl sm:grow-0"
			>
				<CalendarDays aria-hidden="true" />予約を表示
			</Button>
		</form>
		<noscript><p>予約の確認にはJavaScriptが必要です。</p></noscript>
		<div
			tabindex="-1"
			id="notice"
			aria-live="polite"
			aria-atomic="true"
			class="mt-4 scroll-mt-3 rounded-xl text-sm leading-6"
		>
			{#if history.busy}<p>確認しています…</p>{:else if history.notice}<p
					class="rounded-xl bg-secondary p-4"
				>
					{history.notice}
				</p>{/if}
		</div>
		{#if history.login}
			<Button class="mt-3 min-h-12" href={resolve(`/auth?facilityID=${history.facility.trim()}`)}>
				<LockKeyhole aria-hidden="true" />Passkeyでログイン
			</Button>
		{/if}
		{#if history.page}
			<section
				aria-labelledby="result-title"
				tabindex="-1"
				id="results"
				class="mt-7 min-w-0 scroll-mt-4 rounded-2xl"
			>
				{#if detail && selected}
					<Button variant="outline" class="mb-4 min-h-11" disabled={history.busy} onclick={back}>
						<ArrowLeft aria-hidden="true" />一覧に戻る
					</Button>
					<article class="rounded-2xl border bg-card p-5 sm:p-7">
						<div class="flex flex-wrap items-center justify-between gap-3">
							<h2 id="result-title" class="text-xl font-semibold">予約の明細</h2>
							<span class="rounded-full bg-secondary px-3 py-1 text-sm font-semibold">
								{statusLabel(selected)}
							</span>
						</div>
						<p class="mt-3 text-sm tabular-nums">
							予約作成 {displayTime(selected.createdAt)}（日本時間）
						</p>
						<p class="mt-2 text-xs wrap-anywhere text-muted-foreground">
							予約ID {selected.reservationID}
						</p>
						<ul class="mt-4 divide-y border-y">
							{#each detail.items as line, index (index)}
								<li class="py-4">
									<h3 class="font-semibold wrap-anywhere">{line.productName}</h3>
									<p class="mt-1 text-sm leading-6 tabular-nums">{interval(line)}</p>
									<div
										class="mt-3 flex flex-wrap items-baseline justify-between gap-1 text-sm wrap-anywhere tabular-nums"
									>
										<span>
											{money(line.unitPriceMinor, selected.currency)} × {line.quantity}（課金数量）
										</span>
										<strong class="min-w-0 text-base wrap-anywhere">
											{money(line.totalMinor, selected.currency)}
										</strong>
									</div>
								</li>
							{/each}
						</ul>
						<div class="mt-4 flex flex-wrap items-baseline justify-between gap-2">
							<span class="text-sm font-semibold">合計</span>
							<strong class="min-w-0 text-2xl wrap-anywhere tabular-nums">
								{money(selected.totalMinor, selected.currency)}
							</strong>
						</div>
						<div class="mt-5 text-sm leading-6" aria-live="polite">
							{#if statusLabel(selected) === '支払い待ち'}
								<p>
									仮押さえ期限 {displayTime(selected.expiresAt)}:{selected.expiresAt.slice(
										17,
										19
									)}（日本時間）
								</p>
								<p>予約は未確定です。</p>
								{#if history.confirming === selected}
									{@const target = selected}
									<p id="cancel-question" class="mt-5 font-semibold">
										この予約の明細をすべて取り消しますか？
									</p>
									<div class="mt-3 grid grid-cols-2 gap-3">
										<Button
											class="min-h-12"
											variant="outline"
											disabled={history.busy}
											id="keep-booking"
											aria-describedby="cancel-question"
											onclick={() => setConfirmation(null)}
										>
											戻る
										</Button>
										<Button
											class="min-h-12"
											disabled={history.busy}
											onclick={() => show({ type: 'cancel', selected: target })}
										>
											取消を確定
										</Button>
									</div>
								{:else}
									{@const target = selected}
									{#if target.totalMinor !== '0'}
										<p id="checkout-info" class="mt-3 text-muted-foreground">
											決済を始めると、この一覧からは予約を確認・取消できなくなります。
										</p>
										<Button
											class="mt-3 min-h-12 w-full"
											disabled={history.busy}
											aria-describedby="checkout-info"
											onclick={() => show({ type: 'checkout', selected: target })}
										>
											Stripe のテスト決済へ進む <ArrowRight aria-hidden="true" />
										</Button>
									{/if}
									<Button
										class="mt-3 min-h-12 w-full"
										variant="outline"
										disabled={history.busy}
										id="cancel-booking"
										onclick={() => setConfirmation(selected ?? null)}
									>
										予約を取り消す
									</Button>
								{/if}
							{:else if statusLabel(selected) === '期限切れ'}
								<p>仮押さえの期限を過ぎました。在庫への反映には時間がかかる場合があります。</p>
							{:else}
								<p>この予約は取り消されました。</p>
							{/if}
						</div>
					</article>
				{:else}
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<h2 class="text-xl font-semibold" id="result-title">予約一覧</h2>
						<p class="text-sm text-muted-foreground">作成日時が新しい順 · 日本時間</p>
					</div>
					{#if !history.page.reservations.length}
						<p class="rounded-2xl border bg-card p-6">
							この施設に表示できる決済前の予約はありません。
						</p>
					{:else}
						<ul class="grid gap-3">
							{#each history.page.reservations as item (item.reservationID)}
								<li>
									<button
										class="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card p-4 text-left hover:border-primary focus-visible:outline-2 focus-visible:outline-primary sm:p-5"
										type="button"
										disabled={history.busy}
										onclick={() => show({ type: 'detail', selected: item })}
									>
										<span class="flex min-w-0 grow flex-wrap items-center justify-between gap-3">
											<span class="grid min-w-0 gap-2">
												<span
													class="w-fit rounded-full bg-secondary px-3 py-1 text-sm font-semibold"
												>
													{statusLabel(item)}
												</span>
												<span class="text-sm tabular-nums">
													予約作成 {displayTime(item.createdAt)}
												</span>
												<span class="text-xs wrap-anywhere text-muted-foreground">
													予約ID {item.reservationID}
												</span>
											</span>
											<span class="grid min-w-0 gap-2">
												<strong class="min-w-0 text-lg wrap-anywhere tabular-nums">
													{money(item.totalMinor, item.currency)}
												</strong>
												<span class="text-sm font-medium underline underline-offset-4">
													明細を見る
												</span>
											</span>
										</span>
										<ChevronRight class="size-5 shrink-0" aria-hidden="true" />
									</button>
								</li>
							{/each}
						</ul>
						{#if history.page.nextBefore}
							<Button
								class="mt-4 min-h-12 w-full"
								variant="outline"
								disabled={history.busy}
								onclick={() => show({ type: 'list', before: history.page?.nextBefore })}
							>
								次のページ<ArrowRight aria-hidden="true" />
							</Button>
						{/if}
					{/if}
				{/if}
			</section>
		{/if}
	</main>
</div>
