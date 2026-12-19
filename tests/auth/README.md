# 予約カートのローカル結合試験

[`cart.auth.ts`](cart.auth.ts) は、Chromium の仮想 Passkey で新規登録・ログインし、宿泊と翌日のサウナを一緒に見積もり、張数変更後の再見積もり、仮押さえ、支払い待ちの予約作成、別タブからの一覧・明細表示、決済機能が無効な場合の再確認と取消、ログアウトまで確認します。実際の Sauna API と PostgreSQL 18 を使います。Stripe への接続、決済確定、実機の認証は対象外です。

## 実行条件

- **毎回、新規作成した専用の使い捨て VM だけを使います。** 既存の開発 DB、`sauna_atlas_replay`、共有 DB、本番 DB への投入や既存 API の再利用は禁止です。所有確認や接続先の検証ができなければ中止してください。
- macOS、Apple `container`、Bun 1.4.4、Playwright 用 Chromium、予約 API と対応スキーマを含む `sauna-api` のビルドが必要です。[Web の開発手順](../../docs/LOCAL_DEVELOPMENT.md)も参照してください。開始前に 55433、8080、5173 が空いていることを確認します。
- API 側の承認済みローカル DB 用ファイルを、既存の統合試験ランナー経由でのみ使用します。パスワードを生成、表示、コピーしたり、コマンド、接続 URL、環境変数に平文で渡したりしないでください。Web や Playwright に DB 接続情報を渡す必要はありません。
- CDP の仮想認証器だけを使います。実顧客、実際の Passkey、Touch ID、パスワードマネージャーは使えません。秘密鍵の取り出し、Cookie・CSRF・認証情報の出力、trace、video、HAR、スクリーンショット、storageState の保存は禁止です。

## 準備と実行

1. Web のルートでビルドします。Web サーバーは後で Playwright が起動します。

   ```sh
   bun install --frozen-lockfile
   bun run build
   ```

2. API 側の `scripts/local_integration_db.py` の `run_tests(restrict_employment_audit=True)` で新規 VM を作成します。通常の CLI は Swift 試験後に VM を削除します。カート試験には、同じランナーの `run_swift` 呼び出し位置で以下の手順を実行し、終了まで VM を保持するローカルの起動処理が別途必要です。Web リポジトリには VM の起動処理を含めていません。
3. ランナーが今回作成した VM と所有ラベルを照合し、`restricted` モードでスキーマと権限が適用された直後、API 起動前に [cart.sql](../fixtures/cart.sql) を一度だけ投入します。VM 内の OS ユーザー `postgres` で、SQL 全文を次の処理の標準入力へ渡します。DB への接続は非スーパーユーザー `sauna_admin` の peer 認証に限定します。

   ```bash
   set -euo pipefail
   sockets=(/tmp/sauna-integration.*/socket)
   [[ ${#sockets[@]} == 1 && -S "${sockets[0]}/.s.PGSQL.5432" ]]
   exec env -i /usr/lib/postgresql/18/bin/psql -X -w -Atq -v ON_ERROR_STOP=1 \
     -h "${sockets[0]}" -U sauna_admin -d sauna_employment_worker_test
   ```

   終了コード 0 と出力 `seeded` の両方を確認します。投入時にソケット名を確認します。SQL は PostgreSQL 18、使い捨てマーカー、DB 名、Unix ソケット経由の接続、ロール、施設・利用者・認証チャレンジが空であること、アプリの販売ルール追加権限が無効であることを確認します。ガード失敗時は中止し、マーカーの手動設定、権限変更、既存データの削除で回避しないでください。

4. ランナーから受け取った `sauna_app` 用の接続設定と `PGPASSWORD_FILE` のパスだけを API に引き継ぎ、DB が `127.0.0.1:55433/sauna_employment_worker_test` であることを確認します。`SAUNA_LOCAL_AUTH=1`、`BIND_HOST=127.0.0.1`、`PORT=8080` で API を起動します。Stripe 設定は不要です。
5. この API の起動を確認してから、Web のルートで次の 1 件だけを実行します。`SAUNA_CART_FIXTURE` はこのコマンドのみに指定します。省略時はスキップされます。フラグだけでは接続先の安全性を保証できません。

   ```sh
   SAUNA_CART_FIXTURE=disposable-cart-v1 bun run test:auth tests/auth/cart.auth.ts
   ```

   [認証試験用の設定](../../playwright.auth.config.ts) が `http://localhost:5173` で Web を起動します。試験は公開検索で合成の宿泊商品を確認してから、仮想 Passkey を登録します。

6. 下記の結果を確認します。成功・失敗・中断を問わず、今回起動した API を停止し、ランナーの後片付けで今回所有する VM だけを破棄します。再試行には新規 VM を使います。

## 期待する結果

合成施設 `abcdefab-1234-4000-8000-aaaaaaaaaaaa`、3 人、時刻はすべて日本時間です。

| 商品 | 利用期間 | 計算 |
| --- | --- | --- |
| Synthetic overnight tent | 2100-01-01 15:00 ～ 01-03 10:00 | 2 張 × 2 泊 × 500 円 = 2,000 円 |
| Synthetic shared sauna | 2100-01-02 09:00 ～ 11:00 | 3 人 × 2 枠 × 200 円 = 1,200 円 |

最初は宿泊 1 張で合計 2,200 円の見積もりを取得します。宿泊を再検索し、2 張に変更すると、古い合計・期限と仮押さえボタンが消えます。再読み込み後も 2 品と変更した張数を保持し、再見積もりまで予約 API への追加要求がないことを確認します。

再見積もりで合計 3,200 円を確認し、仮押さえと支払い待ちの予約作成に進みます。初回見積もりを含む 4 件がすべて HTTP 200 になることを確認します。同じ顧客セッションでカートが空の新しいタブを開き、一覧と明細を開き、テスト決済を選びます。決済機能の設定がないローカル API が 503 を返したら、再検索して本人の明細を開き直し、取消と取消後の再確認を行います。期待する順序は HTTP 200、200、503、200、200、204、200、200 です。明細が二品とも予約時の価格・数量であること、取消済みでは再度の取消ボタンがないこと、元のタブでログアウトできることを検証します。単独実行時は `1 passed` が期待値です。

DB の確認はブラウザ試験とは別に、同じ VM のソケットから読み取り専用で合成施設に絞って集計します。見積もり 2 件（JPY 2,200 と 3,200）、取消済みの仮押さえと予約が各 1 件、予約総額 JPY 3,200、明細 2 件、解放済み在庫割当 5 件、未解放 0 件、Checkout 試行 0 件が期待値です。報告には集計値と失敗段階だけを使ってください。
