<script lang="ts">
	import { Plus, Pencil } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import type { components } from '#lib/api/schema.js';
	import type { BookingCart } from './controller.svelte.js';
	import { matchingTent, type Search } from './cart.js';

	let {
		booking,
		product,
		search,
		remaining
	}: {
		booking: BookingCart;
		product: components['schemas']['ProductOffering'];
		search: Search;
		remaining: number;
	} = $props();
	let existing = $derived(matchingTent(booking.cart, search, product));
	let tents = $derived<number | undefined>(existing?.tents ?? 1);
	let isTent = $derived(product.kind.endsWith('_tent'));
	let disabled = $derived(booking.busy || booking.locked || booking.retryLoad);
	let unchanged = $derived(existing !== undefined && tents === existing.tents);
	function add() {
		if (disabled || unchanged) return;
		booking.add(search, product, isTent ? (tents ?? 0) : 0, remaining);
		document.getElementById('cart')?.focus();
	}
</script>

<form
	class="mt-4 flex flex-wrap items-end gap-3"
	onsubmit={(event) => {
		event.preventDefault();
		add();
	}}
>
	{#if isTent}
		<label class="inline-grid gap-1 text-sm font-semibold">
			張数{existing ? '（現在' + existing.tents + '張）' : ''}
			<input
				class="min-h-12 w-24 rounded-xl border border-input bg-background px-3 text-base"
				type="number"
				min="1"
				max={remaining}
				required
				step="1"
				inputmode="numeric"
				bind:value={tents}
				{disabled}
			/>
		</label>
	{/if}
	<Button
		class="min-h-12 flex-1 rounded-xl px-4 text-base"
		type="submit"
		disabled={disabled || unchanged}
	>
		{#if existing}<Pencil aria-hidden="true" />張数を変更{:else}<Plus
				aria-hidden="true"
			/>カートに追加{/if}
	</Button>
</form>
