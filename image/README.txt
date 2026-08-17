背景にする券面画像を置くフォルダです。券面ごとに1枚ずつ。

  ぴあ版        ticket.png / ticket.jpg / ticket.jpeg / ticket.webp
  イープラス版  eplus.png / eplus.jpg
  ローチケ版    lawson.png / lawson.jpg

無い券面は、切り替えボタンが押せなくなるだけで他は普通に動きます。
差しかえたらブラウザを再読み込みするだけです。画像の中身が変わったことは自動で検出され、
前の配置は復元されません（同じファイル名・同じサイズの別画像でも大丈夫）。

--- 見本ファイルについて ---

ref.png / ref.jpg / ref2.png / entry_method-*.png は「中身が入った状態の見本」で、
文字の座標を実測するために置いてあるだけです。サイトからは読み込みません（消しても動きます）。

ref.png は実物の公演情報が入っているので .gitignore でコミット対象から外してあります。
ref2.png と entry_method-*.png は ticket.png / lawson.png と中身が同じ重複なので同様に外しています。
公開リポジトリに入れないでください。
