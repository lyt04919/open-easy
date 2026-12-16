/**
 * Global keyboard shortcuts and grid navigation for Open-Easy workspace.
 */
export function getGridCols(view, viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024) {
  if (view === 'list') {
    return 1;
  }
  if (view === 'bento') {
    return viewportWidth >= 1280 ? 3 : viewportWidth >= 768 ? 2 : 1;
  }
  return viewportWidth >= 1280 ? 6 : viewportWidth >= 1024 ? 5 : viewportWidth >= 640 ? 4 : 3;
}

export function useKeyboardNav({
  contextMenu,
  closeContextMenu,
  closeDetail,
  portfolioContextMenu,
  closePortfolioContextMenu,
  closePortfolioDetail,
  showSettingsModal,
  showSyncModal,
  showAddPortfolioModal,
  showCommandPalette,
  showPruneModal,
  selectedProject,
  selectedProjectId,
  selectedPortfolio,
  selectedPortfolioId,
  activeSection,
  headerRef,
  displayedProjects,
  launcherWidth,
  currentView,
  previousView,
  focusedIndex,
  openDetail,
  activateProject,
  handleOpenBrowser,
  handleStartProject
}) {
  function handleKeyDown(e) {
    if (e.defaultPrevented || e.isComposing || e.target?.isContentEditable || e.target?.tagName === 'SELECT') return;
    if (e.target?.closest?.('button') && ['Enter', ' '].includes(e.key)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (showCommandPalette) {
        showCommandPalette.value = !showCommandPalette.value;
      }
      return;
    }

    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      if (e.key === 'Escape') {
        document.activeElement?.blur();
      }
      return;
    }

    if (e.key === 'Escape') {
      if (showCommandPalette?.value) {
        showCommandPalette.value = false;
      } else if (contextMenu.value.visible) {
        closeContextMenu();
      } else if (portfolioContextMenu?.value?.visible) {
        closePortfolioContextMenu?.();
      } else if (showSettingsModal.value) {
        showSettingsModal.value = false;
      } else if (showSyncModal.value) {
        showSyncModal.value = false;
      } else if (showAddPortfolioModal?.value) {
        showAddPortfolioModal.value = false;
      } else if (showPruneModal?.value) {
        showPruneModal.value = false;
      } else if (selectedPortfolio?.value) {
        if (typeof closePortfolioDetail === 'function') closePortfolioDetail();
        else if (selectedPortfolioId) selectedPortfolioId.value = null;
      } else if (selectedProject.value) {
        if (typeof closeDetail === 'function') closeDetail();
        else selectedProjectId.value = null;
      } else if (currentView.value === 'ports') {
        currentView.value = previousView?.value || 'launchpad';
      }
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      headerRef.value?.focusSearch();
    } else if (
      (!activeSection || activeSection.value === 'launcher') &&
      currentView.value !== 'ports' &&
      !selectedProject.value &&
      !selectedPortfolio?.value &&
      !showSyncModal.value &&
      !showAddPortfolioModal?.value &&
      !showSettingsModal.value &&
      !showCommandPalette?.value &&
      !showPruneModal?.value
    ) {
      const total = displayedProjects.value.length;
      if (total === 0) return;

      const cols = getGridCols(currentView.value, launcherWidth?.());
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        focusedIndex.value = (focusedIndex.value + 1) % total;
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        focusedIndex.value = (focusedIndex.value - 1 + total) % total;
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (focusedIndex.value + cols < total) {
          focusedIndex.value += cols;
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (focusedIndex.value - cols >= 0) {
          focusedIndex.value -= cols;
        }
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        const target = displayedProjects.value[focusedIndex.value];
        if (target) {
          openDetail(target);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = displayedProjects.value[focusedIndex.value];
        if (target) {
          if (activateProject) return activateProject(target);
          if (target.status === 'starting') return;
          if (target.status === 'running') {
            handleOpenBrowser(target.frontendUrl);
          } else {
            handleStartProject(target);
          }
        }
      }
    }
  }

  return { handleKeyDown };
}
