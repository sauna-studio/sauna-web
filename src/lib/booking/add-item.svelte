<script lang="ts">
	import { Plus } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import type { components } from '#lib/api/schema.js';
	import type { BookingCart } from './controller.svelte.js';
	import type { Search } from './cart.js';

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
	let tents = $state<number | undefined>(1);
	let isTent = $derived(product.kind.endsWith('_tent'));
	let disabled = $derived(booking.busy || booking.locked || booking.retryLoad);
	function add() {
		if (disabled) return;
		booking.add(search, product, isTent ? (tents ?? 0) : 0);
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
			張数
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
	<Button class="min-h-12 flex-1 rounded-xl px-4 text-base" type="submit" {disabled}>
		<Plus aria-hidden="true" />カートに追加
	</Button>
</form>
