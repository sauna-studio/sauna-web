<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		ShoppingBag,
		Trash2,
		Clock3,
		ArrowRight,
		LockKeyhole,
		Tent,
		Flame
	} from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { kinds } from '#lib/forms/availability.js';
	import type { BookingCart } from './controller.svelte.js';
	import { money, interval, displayTime } from './cart.js';
	let { booking }: { booking: BookingCart } = $props();
	let confirming = $state.raw<BookingCart['progress']>(null);
	let cart = $derived(booking.cart);
	let progress = $derived(booking.progress);
	let quote = $derived(progress?.quote);
	let stage = $derived(progress?.stage);
	let held = $derived(progress && 'hold' in progress);
	async function setConfirmation(target: BookingCart['progress']) {
		confirming = target;
		await tick();
		if (!document.hidden) document.getElementById(target ? 'keep-cart' : 'cancel-cart')?.focus();
	}

	async function act(action: Parameters<BookingCart['act']>[0], trigger: HTMLElement) {
		if (action === 'cancel') {
			if (!confirming || confirming !== booking.progress || booking.busy) return;
			confirming = null;
		}
		if (!(await booking.act(action))) return;
		await tick();
		// A disabled button can keep focus as it becomes the retry action.
		const focused = document.activeElement;
		if (document.hidden || booking.busy || (focused !== document.body && focused !== trigger))
			return;
		const destination =
			action === 'cancel' ? 'cart' : booking.progress ? 'cart-result' : 'cart-notice';
		document.getElementById(destination)?.focus();
	}

	const units = {
		private_sauna: '枠',
		shared_sauna: '人枠',
		day_tent: '張日',
		overnight_tent: '張泊'
	};
</script>

<section
	id="cart"
	aria-labelledby="cart-title"
	tabindex="-1"
	class="mt-8 min-w-0 scroll-mt-4 rounded-3xl border border-border bg-card p-4 focus-visible:outline-2 focus-visible:outline-offset-4 sm:p-6"
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h2 id="cart-title" class="flex items-center gap-2 text-xl font-semibold">
			<ShoppingBag class="size-5 text-primary" aria-hidden="true" />予約カート
		</h2>
		{#if cart}<span class="rounded-full bg-secondary px-3 py-1 text-sm font-medium">
				{cart.people}名 · {cart.items.length}件
			</span>{/if}
	</div>
	<div id="cart-notice" tabindex="-1" aria-live="polite" aria-atomic="true">
		{#if booking.notice}<p class="mt-4 rounded-xl bg-secondary p-3 text-sm leading-6">
				{booking.notice}
			</p>{/if}
		{#if booking.busy}<p class="mt-3 text-sm">確認しています…</p>{/if}
	</div>
	{#if booking.retryLoad}
		<Button class="mt-3 min-h-12" onclick={() => booking.restore()}>カートを再読み込み</Button>
		<details class="mt-4 text-sm">
			<summary class="cursor-pointer py-2">復旧できない場合</summary>
			<p>このタブのカートを消すと、前の操作を再試行できません。在庫の仮押さえは解除されません。</p>
			<Button class="mt-3 min-h-12" variant="outline" onclick={() => booking.discardLocal()}>
				このタブのカートを消去
			</Button>
		</details>
	{:else if cart}
		<p class="mt-2 text-xs leading-5 wrap-anywhere text-muted-foreground">
			施設ID {cart.facilityID} · 日本時間
		</p>
		<ul class="my-3 divide-y divide-border">
			{#each cart.items as line, index (line.productID + line.startsAt)}
				{@const priced = quote?.items[index]}
				<li class="flex min-w-0 items-start gap-3 py-4">
					<div
						class="hidden size-10 shrink-0 place-items-center rounded-full bg-secondary text-primary sm:grid"
					>
						{#if line.tents}<Tent class="size-5" aria-hidden="true" />{:else}<Flame
								class="size-5"
								aria-hidden="true"
							/>{/if}
					</div>
					<div class="min-w-0 flex-1">
						<p class="text-xs text-muted-foreground">
							{kinds[line.kind]}{line.tents ? ' · ' + line.tents + '張' : ''}
						</p>
						<h3 class="mt-1 font-semibold wrap-anywhere">{line.name}</h3>
						<p class="mt-1 text-sm leading-6 tabular-nums">{interval(line)}</p>
						{#if priced && quote}
							<div
								class="mt-2 flex flex-wrap items-baseline justify-between gap-1 wrap-anywhere tabular-nums"
							>
								<span class="text-sm text-muted-foreground">
									{money(priced.unitPriceMinor, quote.currency)} × {priced.units}{units[line.kind]}
								</span>
								<span class="font-semibold">{money(priced.totalMinor, quote.currency)}</span>
							</div>
						{/if}
					</div>
					{#if !booking.locked}
						<Button
							variant="ghost"
							size="icon"
							class="size-11 shrink-0"
							aria-label={line.name + 'を削除'}
							disabled={booking.busy}
							onclick={() => booking.remove(index)}
						>
							<Trash2 aria-hidden="true" />
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
		{#if quote && booking.deadline}
			<div
				id="cart-result"
				tabindex="-1"
				role="status"
				aria-atomic="true"
				aria-labelledby={stage === 'holding' ? 'cart-total' : 'cart-total cart-deadline'}
				aria-describedby={booking.notice ? 'cart-notice cart-stage' : 'cart-stage'}
				class="scroll-mt-4 rounded-xl border-t border-border pt-4"
			>
				<div id="cart-total" class="flex flex-wrap items-baseline justify-between gap-2">
					<span class="font-semibold">合計</span><strong
						class="text-2xl wrap-anywhere tabular-nums"
					>
						{money(quote.totalMinor, quote.currency)}
					</strong>
				</div>
				{#if stage !== 'holding'}
					<p id="cart-deadline" class="mt-3 flex items-start gap-2 text-sm tabular-nums">
						<Clock3 class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
						{held ? '仮押さえ' : '見積もり'}期限 {displayTime(
							booking.deadline
						)}:{booking.deadline.slice(17, 19)}
					</p>
				{/if}
			</div>
		{/if}
		<div id="cart-stage" aria-live="polite" class="mt-4 text-sm leading-6">
			{#if booking.busy && (stage === 'holding' || stage === 'reserving' || stage === 'cancelling')}
				<p>結果が表示されるまでお待ちください。</p>
			{:else if stage === 'holding'}
				<p>仮押さえの結果を確認できていません。同じ内容で再試行できます。</p>
			{:else if booking.expired}
				<p>
					{held
						? '仮押さえの期限を過ぎました。解除を試して、在庫の状態を確認してください。'
						: '見積もりの期限を過ぎました。最新の料金を取得してください。'}
				</p>
			{:else if stage === 'pending'}
				<p class="font-semibold">
					{booking.restored
						? '前回の記録では支払い待ちでした。'
						: '支払い待ちの予約を作成しました。'}
				</p>
				<p>
					{booking.restored
						? 'この記録は最新でない可能性があります。決済を始めた予約は「決済前の予約」には表示されません。'
						: 'まだ予約は確定していません。テスト決済に進むには、「予約を確認」から明細を開いてください。'}
				</p>
			{:else if stage === 'reserving'}
				<p>予約作成の結果が未確認です。同じ仮押さえで再試行できます。</p>
			{:else if stage === 'cancelling'}
				<p>取消結果が未確認です。もう一度取り消してください。</p>
			{:else if stage === 'held'}
				<p>在庫を仮押さえしました。予約は未確定です。変更する場合は先に解除してください。</p>
			{:else if stage === 'quoted'}
				<p>見積もりの段階では在庫を確保していません。仮押さえはこの施設で1件までです。</p>
			{:else}
				<p>同じ施設・人数でサウナとテントを組み合わせられます。見積もりでは在庫を確保しません。</p>
			{/if}
			{#if booking.restored && booking.locked}
				<p class="mt-1 text-xs text-muted-foreground">
					前回の操作内容です。別のタブでの取消や期限切れが反映されていない場合があります。
				</p>
			{/if}
		</div>
		{#if stage === 'pending' || stage === 'reserving' || stage === 'cancelling'}
			<a
				class="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
				href={resolve(`/reservations?facilityID=${cart.facilityID}`)}
			>
				予約を確認
			</a>
		{/if}
		<div class="mt-4 grid gap-3">
			{#if !progress || (stage === 'quoted' && booking.expired)}
				<Button
					class="min-h-12 rounded-xl text-base"
					disabled={booking.busy}
					onclick={(event) => act('quote', event.currentTarget)}
				>
					見積もりを取得<ArrowRight aria-hidden="true" />
				</Button>
			{:else if stage === 'quoted' || stage === 'holding'}
				<Button
					class="min-h-12 rounded-xl text-base"
					disabled={booking.busy}
					onclick={(event) => act('hold', event.currentTarget)}
				>
					{stage === 'holding' ? '仮押さえを再試行' : '仮押さえする'}<ArrowRight
						aria-hidden="true"
					/>
				</Button>
			{:else if confirming === progress}
				<p id="cart-cancel-question" class="text-sm">
					すべての明細を取り消し、確保している在庫を戻しますか？
				</p>
				<div class="grid grid-cols-2 gap-2">
					<Button
						class="min-h-12"
						variant="outline"
						id="keep-cart"
						aria-describedby="cart-cancel-question"
						onclick={() => setConfirmation(null)}
					>
						戻る
					</Button>
					<Button
						class="min-h-12"
						disabled={booking.busy}
						onclick={(event) => act('cancel', event.currentTarget)}
					>
						取消を確定
					</Button>
				</div>
			{:else}
				{#if (stage === 'held' || stage === 'reserving') && !booking.expired}
					<Button
						class="min-h-12 rounded-xl text-base"
						disabled={booking.busy}
						onclick={(event) => act('reserve', event.currentTarget)}
					>
						{stage === 'held' ? '支払い待ちの予約を作成' : '予約作成を再試行'}
					</Button>
				{/if}
				<Button
					class="min-h-12 rounded-xl"
					variant="outline"
					disabled={booking.busy}
					id="cancel-cart"
					onclick={() => setConfirmation(progress)}
				>
					{stage === 'held'
						? '仮押さえを解除'
						: stage === 'cancelling'
							? '取消を再試行'
							: '予約を取り消す'}
				</Button>
			{/if}
		</div>
	{:else if !booking.busy}
		<p class="mt-3 text-sm leading-6 text-muted-foreground">
			空きのある商品を選んでください。サウナとテントを一緒に見積もれます。
		</p>
	{/if}
	{#if booking.login}
		<Button class="mt-4 min-h-12 w-full rounded-xl" href={resolve('/auth')}>
			<LockKeyhole aria-hidden="true" />Passkeyでログイン
		</Button>
	{/if}
</section>
