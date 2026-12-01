function StartScreen({ onStartGame }) {
  return (
    <div className="screen start-screen">
      <img
        src="/img/issenode.jpg"
        className="logo-img"
        alt="いっせーのーで"
        onError={(e) => { e.target.style.display = 'none' }}
      />
      <h1 className="title">指スマ Game</h1>
      <p className="subtitle">〜 いっせーのーで！ 〜</p>
      <div className="rules">
        <h3>ルール説明</h3>
        <p>1. 先攻・後攻はランダムで決定されます。</p>
        <p>2. <b>自分のターン（青枠）：</b>自分の上げる指と、全体の合計予想数を同時に選んで決定します。</p>
        <p>3. <b>相手のターン（赤枠）：</b>自分の上げる指だけを選びます。予想コールは相手が決めます。</p>
        <p>4. 予想が当たると、当てられた側の手が1本減ります。先に両手が無くなった方の勝ち！</p>
      </div>
      <button className="btn btn-start" onClick={onStartGame}>
        ゲームスタート
      </button>
    </div>
  )
}

export default StartScreen
