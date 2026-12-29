<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { Send } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { displayTime } from './cart.js';
	import type { Summary } from './client.js';
	import type { Conversation } from './conversation.svelte.js';
	import { messageLimit, messageText } from './messages.js';

	let { conversation, booking }: { conversation: Conversation; booking: Summary } = $props();
	onMount(() => conversation.open(booking));
	const checked = $derived(messageText(conversation.text));
	const tooLong = $derived('count' in checked && checked.count > messageLimit);

	async function act(work: Promise<void>, otherwise: string) {
		await work;
		await tick();
		if (document.hidden) return;
		const told = conversation.notice || conversation.key;
		document.getElementById(told ? 'message-notice' : otherwise)?.focus();
	}
	async function abandon() {
		conversation.abandon();
		await tick();
		document.getElementById('message-text')?.focus();
	}
</script>

<section aria-labelledby="messages-title" class="mt-4 rounded-2xl border bg-card p-5 sm:p-7">
	<h2 id="messages-title" class="text-xl font-semibold">施設とのメッセージ</h2>
	<p class="mt-3 text-sm leading-6 text-muted-foreground">
		この予約について施設とやり取りできます。返信が届いてもお知らせは送られないため、この画面でご確認ください。急ぎの用件には使えません。
	</p>
	{#if conversation.loaded}
		{#if conversation.hasEarlier}
			<Button
				class="mt-4 min-h-11 w-full"
				variant="outline"
				disabled={conversation.busy}
				onclick={() => act(conversation.loadEarlier(), 'message-list')}
			>
				以前のメッセージを表示
			</Button>
		{/if}
		{#if conversation.messages.length}
			<ol id="message-list" tabindex="-1" class="mt-4 grid gap-3" aria-label="メッセージ">
				{#each conversation.messages as message (message.number)}
					{@const own = message.from === 'customer'}
					<li
						class={[
							'max-w-[85%] min-w-0 rounded-2xl p-4 text-sm',
							own ? 'justify-self-end bg-secondary' : 'justify-self-start border'
						]}
					>
						<p class="flex flex-wrap items-baseline gap-x-3">
							<strong>{own ? 'あなた' : '施設'}</strong>
							<time class="text-xs text-muted-foreground tabular-nums" datetime={message.sentAt}>
								{displayTime(message.sentAt)}
							</time>
						</p>
						<p class="mt-1 leading-6 wrap-anywhere whitespace-pre-wrap">{message.text}</p>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="mt-4 text-sm">まだメッセージはありません。</p>
		{/if}
	{:else if !conversation.busy}
		<Button
			class="mt-4 min-h-11"
			variant="outline"
			onclick={() => act(conversation.load(), 'message-text')}
		>
			メッセージを読み込む
		</Button>
	{/if}
	<div
		id="message-notice"
		tabindex="-1"
		role="status"
		aria-label="メッセージの状況"
		class="mt-4 rounded-xl text-sm leading-6"
	>
		{#if conversation.busy}
			<p>確認しています…</p>
		{:else if conversation.key || conversation.notice}
			<div class="grid gap-2 rounded-xl bg-secondary p-4">
				{#if conversation.key}
					<p>
						<strong>
							送信できたか確認できていません。
						</strong>下のメッセージは、すでに届いている場合があります。「同じ内容で送り直す」を押しても、二重には届きません。
					</p>
				{/if}
				{#if conversation.notice}<p>{conversation.notice}</p>{/if}
			</div>
		{/if}
	</div>
	{#if conversation.loaded}
		<form
			class="mt-4 grid gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				void act(conversation.send(), 'message-text');
			}}
		>
			<label class="text-sm font-semibold" for="message-text">メッセージ（1000文字まで）</label>
			<!-- A disabled field would drop the focus and the keyboard while sending. -->
			<textarea
				id="message-text"
				class="min-h-28 w-full min-w-0 rounded-xl border border-input bg-background p-3 text-base read-only:opacity-60"
				rows="4"
				autocomplete="off"
				aria-describedby={tooLong ? 'message-problem message-hint' : 'message-hint'}
				aria-invalid={tooLong}
				readonly={conversation.busy || conversation.key !== null}
				bind:value={conversation.text}></textarea>
			<p id="message-hint" class="text-xs leading-5 text-muted-foreground">
				カード番号や暗証番号は書かないでください。送ったメッセージは変更も削除もできません。書きかけの文は、このページを開いている間だけ残ります。
			</p>
			{#if tooLong && 'problem' in checked}
				<p id="message-problem" class="text-sm font-semibold">{checked.problem}</p>
			{/if}
			<Button class="min-h-12" type="submit" disabled={conversation.busy}>
				<Send aria-hidden="true" />{conversation.key ? '同じ内容で送り直す' : '施設に送信'}
			</Button>
			{#if conversation.key}
				<Button class="min-h-12" variant="outline" disabled={conversation.busy} onclick={abandon}>
					送り直さずに新しく書く
				</Button>
			{/if}
		</form>
	{/if}
</section>
