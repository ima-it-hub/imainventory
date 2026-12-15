import { useState } from 'react'
import { Calculator, Delete } from 'lucide-react'

function compute(left, right, operator) {
  if (operator === '+') return left + right
  if (operator === '-') return left - right
  if (operator === '*') return left * right
  if (operator === '/') return right === 0 ? NaN : left / right
  return right
}

function formatDisplay(value) {
  if (!Number.isFinite(value)) return 'Error'
  const rounded = Math.round(value * 100) / 100
  return String(rounded)
}

export default function QuantityCalculator({ label, onApply, onClose }) {
  const [display, setDisplay] = useState('0')
  const [stored, setStored] = useState(null)
  const [operator, setOperator] = useState(null)
  const [fresh, setFresh] = useState(true)

  function inputDigit(digit) {
    setDisplay((current) => {
      if (current === 'Error' || fresh || current === '0') return digit
      if (current.replace('-', '').length >= 10) return current
      return `${current}${digit}`
    })
    setFresh(false)
  }

  function clearAll() {
    setDisplay('0')
    setStored(null)
    setOperator(null)
    setFresh(true)
  }

  function backspace() {
    setDisplay((current) => {
      if (fresh || current === 'Error' || current.length <= 1) return '0'
      return current.slice(0, -1)
    })
    setFresh(false)
  }

  function chooseOperator(next) {
    const current = Number(display)
    if (!Number.isFinite(current)) return
    if (operator && stored != null && !fresh) {
      const result = compute(stored, current, operator)
      setStored(Number.isFinite(result) ? result : null)
      setDisplay(formatDisplay(result))
    } else {
      setStored(current)
    }
    setOperator(next)
    setFresh(true)
  }

  function equals() {
    const current = Number(display)
    if (!Number.isFinite(current)) return
    const result = operator == null || stored == null ? current : compute(stored, current, operator)
    if (!Number.isFinite(result)) {
      setDisplay('Error')
      setStored(null)
      setOperator(null)
      setFresh(true)
      return
    }
    const quantity = Math.round(result)
    setDisplay(String(quantity))
    setStored(null)
    setOperator(null)
    setFresh(true)
    if (quantity >= 0) onApply(quantity)
  }

  const keys = [
    ['7', '8', '9', '/'],
    ['4', '5', '6', '*'],
    ['1', '2', '3', '-'],
    ['0', 'C', '=', '+'],
  ]

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <button type="button" onClick={onClose} className="text-xs font-semibold text-slate-500 hover:text-slate-800">
          Close
        </button>
      </div>
      <div className="mb-2 flex items-center gap-2">
        <div className="min-w-0 flex-1 truncate rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-lg font-bold tabular-nums text-slate-900">
          {display}{operator && fresh ? ` ${operator}` : ''}
        </div>
        <button
          type="button"
          onClick={backspace}
          aria-label="Delete last digit"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700"
        >
          <Delete className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {keys.flat().map((key) => {
          const isOperator = ['+', '-', '*', '/'].includes(key)
          const isEquals = key === '='
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                if (key === 'C') clearAll()
                else if (key === '=') equals()
                else if (isOperator) chooseOperator(key)
                else inputDigit(key)
              }}
              className={`h-11 rounded-lg text-base font-semibold ${
                isEquals
                  ? 'bg-sky-600 text-white'
                  : isOperator
                    ? 'bg-slate-200 text-slate-900'
                    : 'border border-slate-200 bg-white text-slate-900'
              }`}
            >
              {key === '*' ? '×' : key === '/' ? '÷' : key}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function CalculatorButton({ label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Open calculator for ${label}`}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-sky-700 hover:bg-sky-50"
    >
      <Calculator className="h-4 w-4" />
    </button>
  )
}
