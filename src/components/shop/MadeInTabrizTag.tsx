import styles from './MadeInTabrizTag.module.css'

export function MadeInTabrizTag() {
  return (
    <span className={styles.tag} role="img" aria-label="ساخت تبریز" dir="rtl">
      <span className={styles.sway}>
        <svg className={styles.svg} viewBox="0 0 98 148" aria-hidden="true" focusable="false">
          <path
            className={styles.body}
            fillRule="evenodd"
            d="M24 12 L74 12 Q90 12 90 28 L90 122 Q90 138 74 138 L24 138 Q8 138 8 122 L8 28 Q8 12 24 12 Z M49 17 A6.5 6.5 0 1 0 49 30 A6.5 6.5 0 1 0 49 17 Z"
          />
          <circle className={styles.holeRing} cx="49" cy="23.5" r="6.5" />
          <path className={styles.cord} d="M49 22 C46 10 38 4 30 6 C22 8 20 16 24 22" />
          <text className={styles.title} x="49" y="60" textAnchor="middle">ساخت</text>
          <text className={styles.title} x="49" y="99" textAnchor="middle">تبریز</text>
          <line className={styles.divider} x1="30" y1="114" x2="68" y2="114" />
          <text className={styles.subtitle} x="49" y="129" textAnchor="middle">کفش پانیک</text>
        </svg>
      </span>
    </span>
  )
}
