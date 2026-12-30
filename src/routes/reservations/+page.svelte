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
	import ConversationPanel from '#lib/booking/conversation-panel.svelte';
	import { Conversation } from '#lib/booking/conversation.svelte.js';
	import { Reservations } from '#lib/booking/reservations.svelte.js';
	import { displayTime, money, interval } from '#lib/booking/cart.js';
	import { canCheckout, type Scope, type Summary } from '#lib/booking/client.js';
	import {
		asksForContact,
		explanation,
		isOverdue,
		refundLabel,
		statusLabel
	} from '#lib/booking/status.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const history = new Reservations();
	const conversation = new Conversation(history);
	// The old page stays interactive while the next route is loading.
	beforeNavigate(() => history.interrupt());
	let ready = $state(false);
	onMount(() => {
		history.facility = data.facilityID;
		ready = true;
		return history.mount();
	});
	let detail = $derived(history.detail);
	let selected = $derived(detail?.reservation);
	const scopes: { value: Scope; label: string; hint: string }[] = [
		{
			value: 'before_checkout',
			label: '決済前の予約',
			hint: '支払い待ち、支払い前に取り消した予約、期限切れ'
		},
		{
			value: 'history',
			label: '決済後も含むすべて',
			hint: '予約の確定、取消、返金の状況も表示'
		}
	];
	async function show(action: Parameters<Reservations['run']>[0]) {
		if (navigating.to) return;
		const { scope } = history;
		await history.run(action);
		await tick();
		// Changing the range cancels the request. Keep focus on the selected range.
		if (scope !== history.scope) return;
		if (action.type === 'cancel' && document.activeElement !== document.body) return;
		if (history.offer) {
			document.getElementById('decline-cancellation')?.focus();
			return;
		}
		if (!document.hidden) document.getElementById(history.notice ? 'notice' : 'results')?.focus();
	}
	async function setConfirmation(target: Summary | null) {
		history.confirming = target;
		await tick();
		if (!document.hidden)
			document.getElementById(target ? 'keep-booking' : 'cancel-booking')?.focus();
	}
	async function decline() {
		history.offer = null;
		await tick();
		if (!document.hidden) document.getElementById('preview-cancellation')?.focus();
	}
	const refundDeadline = (firstUseAt: string) =>
		new Date(Date.parse(firstUseAt) - 86_400_000).toISOString();
	async function back() {
		history.closeDetail();
		await tick();
		document.getElementById('results')?.focus();
	}
</script>

<svelte:head>
	<title>予約の確認 | Sauna Studio</title><meta name="robots" content="noindex" />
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
			<h1 class="text-3xl font-semibold tracking-tight">予約の確認</h1>
			<p class="mt-3 text-sm leading-6 text-muted-foreground">
				ログイン中のご本人が作成した予約を施設ごとに確認できます。仮押さえのみのものは表示されません。
			</p>
			<p class="mt-3 border-l-2 border-primary pl-3 text-sm leading-6">
				<strong>Stripe から戻った方へ</strong><br />
				この画面に戻っただけでは、支払いや予約は確定しません。「決済後も含むすべて」を選ぶと状況を確認できます。表示できない場合は施設にご確認ください。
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
						history.interrupt();
						history.facility = event.currentTarget.value;
					}}
					maxlength="64"
					required
				/>
			</label>
			<fieldset class="grid w-full min-w-0 gap-2">
				<legend class="mb-2 text-sm font-semibold">表示する範囲</legend>
				<div class="grid gap-2 sm:grid-cols-2">
					{#each scopes as { value, label, hint } (value)}
						<label
							class="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-input bg-background p-3 has-checked:border-primary has-focus-visible:outline-2 has-focus-visible:outline-primary"
						>
							<input
								class="mt-1 size-4 shrink-0 accent-primary"
								type="radio"
								name="scope"
								aria-labelledby={`scope-${value}`}
								aria-describedby={`scope-${value}-hint`}
								{value}
								checked={history.scope === value}
								onchange={() => {
									history.interrupt(
										history.page || history.busy
											? '表示する範囲を変更しました。「予約を表示」を押してください。'
											: ''
									);
									history.scope = value;
								}}
							/>
							<span class="grid min-w-0 gap-1">
								<span id={`scope-${value}`} class="text-sm font-semibold">{label}</span>
								<span id={`scope-${value}-hint`} class="text-xs leading-5 text-muted-foreground">
									{hint}
								</span>
							</span>
						</label>
					{/each}
				</div>
			</fieldset>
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
								{statusLabel(selected, history.now)}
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
							{#if refundLabel(selected)}
								<p class="font-semibold">返金の状況: {refundLabel(selected)}</p>
							{/if}
							<p>{explanation(selected, history.now)}</p>
							{#if asksForContact(selected)}
								<p class="mt-3 rounded-xl bg-secondary p-4">
									<strong>施設での確認が必要です。</strong><br />
									もう一度支払ったり予約し直したりする前に、予約IDを添えて施設にご連絡ください。
								</p>
							{/if}
							{#if history.pending}
								{@const pending = history.pending}
								<div class="mt-3 rounded-xl bg-secondary p-4">
									<p><strong>取消の申請結果が未確認です。</strong></p>
									<p>
										取消料 {money(pending.feeMinor, pending.currency)}、返金予定額 {money(
											pending.refundMinor,
											pending.currency
										)}で申請しました。受け付けられている場合があります。
									</p>
									<Button
										class="mt-3 min-h-12 w-full"
										disabled={history.busy}
										onclick={() => show({ type: 'lookup', pending })}
									>
										申請結果を確認
									</Button>
									{#if history.resendable}
										<Button
											class="mt-3 min-h-12 w-full"
											variant="outline"
											disabled={history.busy}
											onclick={() => show({ type: 'resend', pending })}
										>
											同じ内容で申請し直す
										</Button>
									{/if}
								</div>
							{:else if history.offer}
								{@const offer = history.offer}
								<div
									class="mt-3 rounded-xl border p-4"
									role="group"
									aria-labelledby="cancellation-title"
								>
									<h3 id="cancellation-title" class="font-semibold">予約全体の取消内容</h3>
									<dl
										id="cancellation-amounts"
										class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 tabular-nums"
									>
										<dt>取消料</dt>
										<dd class="min-w-0 text-right font-semibold wrap-anywhere">
											{money(offer.feeMinor, offer.currency)}
										</dd>
										<dt>返金予定額</dt>
										<dd class="min-w-0 text-right font-semibold wrap-anywhere">
											{money(offer.refundMinor, offer.currency)}
										</dd>
									</dl>
									<p id="cancellation-terms" class="mt-3">
										{#if offer.refundMinor === '0'}
											最初の利用開始まで24時間を切っているため、返金はありません。申請できるのは、利用開始（{displayTime(
												offer.firstUseAt
											)}、日本時間）の前までです。
										{:else if offer.customerRule === 'at_least_24_hours_before'}
											最初の利用開始の24時間前（{displayTime(
												refundDeadline(offer.firstUseAt)
											)}、日本時間）までに受け付けた場合は、全額を返金します。
										{:else}
											最初の利用開始（{displayTime(
												offer.firstUseAt
											)}、日本時間）より前に受け付けた場合は、全額を返金します。
										{/if}
										金額は申請時に確認し直します。変わった場合は受け付けません。取り消した予約は元に戻せません。
									</p>
									<div class="mt-3 grid grid-cols-2 gap-3">
										<Button
											class="min-h-12"
											variant="outline"
											disabled={history.busy}
											id="decline-cancellation"
											aria-describedby="cancellation-amounts cancellation-terms"
											onclick={decline}
										>
											戻る
										</Button>
										<Button
											class="min-h-12"
											disabled={history.busy}
											aria-describedby="cancellation-amounts cancellation-terms"
											onclick={() => show({ type: 'apply', offer })}
										>
											取消を申請
										</Button>
									</div>
								</div>
							{:else if selected.actions.includes('preview_cancellation') && history.unused}
								<p id="cancellation-info" class="mt-3 text-muted-foreground">
									予約全体を取り消せます。先に取消料と返金予定額を確認します。確認だけでは取り消されません。
								</p>
								<Button
									class="mt-3 min-h-12 w-full"
									variant="outline"
									disabled={history.busy}
									id="preview-cancellation"
									aria-describedby="cancellation-info"
									onclick={() => show({ type: 'preview', selected: selected! })}
								>
									取消料を確認
								</Button>
							{:else if selected.status === 'confirmed' && !selected.needsReview && history.unused}
								<p class="mt-3 text-muted-foreground">
									確定した予約の取消は、この画面では受け付けていません。施設にご連絡ください。
								</p>
							{/if}
							{#if selected.actions.length && selected.status === 'pending_payment' && !isOverdue(selected, history.now)}
								<p>
									仮押さえ期限 {displayTime(selected.expiresAt)}:{selected.expiresAt.slice(
										17,
										19
									)}（日本時間）
								</p>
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
									{@const resumes = target.actions.includes('resume_checkout')}
									{#if canCheckout(target)}
										<p id="checkout-info" class="mt-3 text-muted-foreground">
											{resumes
												? '始めた決済の画面をもう一度開きます。'
												: '決済を始めると「決済前の予約」には表示されなくなり、仮押さえの取消はできなくなります。その後は「決済後も含むすべて」で状況を確認してください。表示できない場合は施設にご確認ください。'}
										</p>
										<Button
											class="mt-3 min-h-12 w-full"
											disabled={history.busy}
											aria-describedby="checkout-info"
											onclick={() => show({ type: 'checkout', selected: target })}
										>
											{resumes ? 'Stripe のテスト決済を再開' : 'Stripe のテスト決済へ進む'}
											<ArrowRight aria-hidden="true" />
										</Button>
									{/if}
									{#if target.actions.includes('cancel_hold')}
										<Button
											class="mt-3 min-h-12 w-full"
											variant="outline"
											disabled={history.busy}
											id="cancel-booking"
											onclick={() => setConfirmation(target)}
										>
											予約を取り消す
										</Button>
									{/if}
								{/if}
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
							{history.scope === 'history'
								? 'この施設に表示できる予約はありません。'
								: 'この施設に表示できる決済前の予約はありません。決済を始めた予約は「決済後も含むすべて」で確認できます。表示できない場合は、予約し直す前に施設にご確認ください。'}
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
													{statusLabel(item, history.now)}
												</span>
												{#if refundLabel(item)}
													<span class="text-sm font-medium">{refundLabel(item)}</span>
												{/if}
												{#if asksForContact(item) && item.status !== 'under_review'}
													<span class="text-sm font-medium">要確認</span>
												{/if}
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
			{#if selected}
				{#key selected.reservationID}
					<ConversationPanel {conversation} booking={selected} />
				{/key}
			{/if}
		{/if}
	</main>
</div>
