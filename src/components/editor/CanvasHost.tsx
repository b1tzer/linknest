import { forwardRef, useImperativeHandle, useRef } from 'react'

export interface CanvasHostHandle {
  /** 画布容器元素（EditorController 挂载点）。 */
  readonly element: HTMLElement | null
}

/**
 * 中央画布宿主组件。
 * 通过 ref 暴露容器 DOM 给 EditorController 挂载 Mind Elixir 实例，
 * 画布生命周期完全由控制器命令式管理。
 */
export const CanvasHost = forwardRef<CanvasHostHandle, { className?: string }>(
  function CanvasHost({ className }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null)

    useImperativeHandle(
      ref,
      () => ({
        get element() {
          return containerRef.current
        },
      }),
      [],
    )

    return <div ref={containerRef} className={className} data-testid="canvas-host" />
  },
)
