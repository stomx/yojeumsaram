"use client";
import { useEffect } from "react";

export default function Home() {
  useEffect(() => {
    // ② 메뉴 아이콘 클릭 핸들러
    const menuBtn = document.querySelector(".ic-menu");
    const handleMenuClick = () => {
      const body = document.body;
      const isOpen = body.getAttribute("data-menu") === "open";
      body.setAttribute("data-menu", isOpen ? "close" : "open");
    };
    menuBtn?.addEventListener("click", handleMenuClick);

    
    // calItem 클릭 시 SHOW 토글
    const items = document.querySelectorAll(".content > .style-calendar > .calItem > .wrap");

    const handleClick = (e: Event) => {
      const target = e.currentTarget as HTMLElement;
      // 가장 가까운 calItem 부모 찾기
      const parentCalItem = target.closest(".calItem");
      if (!parentCalItem?.classList.contains("noImg")) {
      parentCalItem?.classList.toggle("SHOW");
      }
    };

    items.forEach((item) => item.addEventListener("click", handleClick));

    // btnClose 클릭 시 가까운 SHOW 제거
    const closeBtns = document.querySelectorAll("#btnClose");

    const handleClose = (e: Event) => {
      const target = e.target as HTMLElement;
      const parentShow = target.closest(".SHOW");
      if (parentShow) parentShow.classList.remove("SHOW");
    };

    closeBtns.forEach((btn) => btn.addEventListener("click", handleClose));

    // cleanup
    return () => {
      items.forEach((item) => item.removeEventListener("click", handleClick));
      closeBtns.forEach((btn) => btn.removeEventListener("click", handleClose));
    };
  }, []);

  return (
    <body>
      
        <header>
          <div className="wrap style-calendar">
            <div className="calItem"><div className="wrap"><h2 className="font-point ">요즘사람 <br />주식회사</h2></div></div>
            <div className="calItem"><div className="wrap"></div></div>
            <div className="calItem"><div className="wrap"></div></div>
            <div className="calItem"><div className="wrap"></div></div>
            <div className="calItem"><div className="wrap"></div></div>
            <div className="calItem"><div className="wrap"></div></div>
            <div className="calItem NOW"><div className="wrap"><a href="https://yojeumsaram.com"><h4>상황판</h4></a></div></div>
            {/* <div className="calItem"><div className="wrap"><a href=""><h4>사람들</h4></a></div></div>
            <div className="calItem"><div className="wrap"><a href=""><h4>이야기</h4></a></div></div> */}
            
            <div className="calItem" data-resp="M">
              <button className="ic-menu">
                <span></span>
                <span></span>
                <span></span>
              </button>
            </div>
          </div>
        </header>
    <section className="main">
      <nav>
        <div className="wrap style-calendar">
          <div className="calItem NOW"><div className="wrap">
            <button type="button"><h5>22세기 기술</h5></button>
            </div></div>
          {/* <div className="calItem inbox"><div className="wrap"><button type="button" className="box"><h5 className="flex-1">활동 달력</h5><h5>12</h5></button></div></div>
          <div className="calItem inbox"><div className="wrap"><button type="button" className="box"><h5 className="flex-1">이야기</h5><h5 className="NOTI"><b className="font-black">1</b>/12</h5></button></div></div> */}
          <div className="calItem"></div>
          <div className="calItem"></div>
          <div className="calItem"></div>
          <div className="calItem"></div>
          <div className="calItem"></div>
          <div className="calItem"></div>
          {/* <div className="calItem fit"><div className="wrap"><i className="ic-lang"></i><select className="flex-1"><option>한국어</option><option>English</option></select></div></div> */}
        </div>
      </nav>
      <div className="content">
        <div className="wrap style-calendar">
          <div className="calItem noImg"><div className="wrap"><h4>6</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>13</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>14</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>15</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>1</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>2</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>3</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>4</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>5</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>7</h4></div></div>
          <div className="calItem"><div className="wrap">
              <h4>12</h4>
              <div className="img" style={{ backgroundImage: 'url(/content/tech-12_001.png)' }}></div>
            </div>
            <div className="detail">
              <button type="button" className="ic-close" id="btnClose"></button>
              <div className="wrap style-calendar">
              <div className="calItem"><div className="wrap">
                <h1 className="font-point">12</h1>
                <h4 className="info">지속가능 <br />소비―생산</h4>
              </div></div>
              <div className="calItem inbox"><div className="wrap">
                <button type="button" className="box NOW">
                <i className="logo" style={{ backgroundImage: 'url(/content/tech-12_001symbol.svg)' }}></i>
                <h5 className="flex-1">더디</h5>
                </button>
                <div className="box"></div>
                <div className="box"></div>
                <div className="box"></div>

              </div></div>
              <div className="calItem"><div className="wrap">
                <h5 className="font-point color-gray500 title">소개</h5>
                <h6 className="info">전자명찰 더디패 <br/>행사운영 더디터 <br/>참여기록 더디:랑 <br/>모든행사 의 탄소중립으로!</h6>
                <div className="flex">
                <a href="https://pf.kakao.com/_Fxlxkvn/chat" target="_blank" className="ic-kakao" rel="noopener"></a>
                <a href="https://www.instagram.com/duhdi.life/" target="_blank" className="ic-insta" rel="noopener"></a>
                </div>
              </div></div>
              <div className="calItem"><div className="wrap">
                <h5 className="font-point color-gray500 title">홍보</h5>
                <a href="https://pf.kakao.com/_Fxlxkvn/chat"  target="_blank"  className="info" rel="noopener">
                <h6><b>2026년 5월</b></h6>
                <h6>더디패 ~80명 <br/>행사 모집中</h6>
                <div className="flex">
                  <i><b className="font-black">→</b></i>
                </div>
                </a>
                <div className="img" style={{ backgroundImage: 'url(/content/tech-12_001pm.png)' }}></div>
              </div></div>
              <div className="calItem"></div>
              <div className="calItem"></div>
              <div className="calItem"><div className="wrap"><h1 className="font-point point-accent">종이없는 행사는<br/>　명찰―제로 부터</h1></div></div>
              </div>
            </div>
            </div>
          <div className="calItem noImg"><div className="wrap"><h4>8</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>9</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>10</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>11</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>16</h4></div></div>
          <div className="calItem noImg"><div className="wrap"><h4>17</h4></div></div>
        </div>
      </div>
    </section>
    
        <footer>
          <div className="wrap style-calendar">
            <div className="calItem inbox"><div className="wrap">
              <div className="box">
                <i className="ic-call"></i>
                <a href="tel:+82-2-2135-7050" className="flex-1"><h6>+82-2-2135-7050</h6></a>
                <a href="https://pf.kakao.com/_Fxlxkvn/chat" target="_blank" className="ic-chat" rel="noopener"></a>
              </div>
              <div className="box"><i className="ic-mail"></i><a href="mailto:ceo@yojeumsaram.com" className="flex-1"><h6>ceo@yojeumsaram.com</h6></a></div>
            </div></div>
            <div className="calItem"><div className="wrap">
              <h6 className="flex-1">경기도 성남시 중원구 <br />갈마치로245 <br />5층 14호</h6>
              {/* <button className="ic-copy"></button> */}
            </div></div>
            <div className="calItem col3"><div className="wrap"><h4 className="font-point flex-1">요즘사람, 22세기의 <br/>오늘기술을 만듭니다.</h4><i className="ic-logo"></i></div></div>
            <div className="calItem"></div>
            <div className="calItem"><div className="wrap"><h5>ⓒ</h5><h6 className="flex-1">2026 요즘사람 주식회사. <br />모든 권리 보유.</h6></div></div>
          </div>
        </footer>
    </body>
  );
}