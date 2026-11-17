export {};

declare module "./module/utils/internal.mjs" {
  type BuffTargetItem = {
    /**
     * The buff target's label.
     */
    label?: string;
    /**
     * The buff target's category.
     */
    category: string;
    /**
     * The URL to an icon.
     */
    icon?: string;
    /**
     * If true, this target has no type
     */
    untyped?: boolean;
    /**
     * Buff type limitations
     */
    types: {
      /**
       * A list of disallowed buff types
       */
      exclude: string[];
      /**
       * A list of allowed buff types. Supersedes types.exclude if supplied, and disallows all other types
       */
      include: string[];
    };
  };

  /**
   * Filter options shared between document types.
   */
  type FilterOptions<T> = {
    /**
     * Type of actors to exclude.
     */
    exclude?: string[];

    /**
     * Type of actors to include if `exclude` not given.
     */
    include?: string[];

    /**
     * Function to filter actors if neither `exclude` nor `include` given.
     */
    fn?: (data: T, { actor, item }: { actor: pf1.documents.ActorPF; item: pf1.documents.ItemPF }) => boolean;
  };

  /**
   * Buff target or category data.
   *
   * @see {@link pf1.utils.internal.isValidChangeTarget}.
   */
  type IsValidChangeData = {
    /**
     * Determine filters applied to this buff target depending on the object type.
     */
    filters?: {
      /**
       * Filters to apply on actor documents.
       */
      actor?: FilterOptions<IsValidChangeData>;

      /**
       * Filters to apply on item documents.
       */
      item?: FilterOptions<IsValidChangeData>;
    };
  };

  /**
   * Additional options.
   *
   * @see {@link pf1.utils.internal.isValidChangeTarget}.
   */
  type IsValidChangeOptions = {
    actor?: pf1.documents.ActorPF;
    item?: pf1.documents.ItemPF;
  };

  /**
   * Object with the validity of all given options.
   *
   * @see {@link pf1.utils.internal.isValidChangeTarget}.
   */
  type ValidityStatement = {
    /**
     * Whether this buff target is valid or not for given actor.
     */
    actor?: boolean;

    /**
     * Whether this buff target is valid or not for given item.
     */
    item?: boolean;

    /**
     * Whether this buff target is valid for both actor and item.
     */
    valid: boolean;
  };

  type SkillInfo = {
    label: string;
    grouping: string;
    identifier: string;
    fullIdentifier: string;
  };
}
