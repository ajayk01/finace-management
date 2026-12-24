"use client";

import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { CalendarIcon, Loader2, Edit2, Trash2, Copy, X, Eye, Users } from 'lucide-react';
import { format, parse } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { transaction } from '@/lib/db';
import { AddExpenseDialog } from './add-expense-dialog';
import { AddIncomeDialog } from './add-income-dialog';
import { AddInvestmentDialog } from './add-investment-dialog';
import { ViewTransactionDetailsDialog } from './view-transaction-details-dialog';
interface Transaction {
  id: string;
  date: string | null;
  time?: string;
  description: string;
  amount: number;
  type: 'Income' | 'Expense' | 'Investment' | 'Transfer' | 'Splitwise Settlement';
  category?: string;
  subCategory?: string;
  accountId?: string;
  accountName?: string;
  categoryId?: string;
  subCategoryId?: string;
  investmentAccountId?: string;
  investmentAccountName?: string;
  // Splitwise fields
  splitwiseGroupId?: string;
  splitwiseGroupName?: string;
  splitwiseUserIds?: string[];
  splitType?: 'equal' | 'custom';
  customAmounts?: Record<string, number>;
  capId?: string;
  splitwiseDetails?: {
    splitwiseTransactionId: string;
    friendId: string;
    friendName: string;
    splitwiseFriendId: string;
    splitAmount: number;
  }[];
}

interface Category {
  id: string;
  name: string;
}

interface SubCategory {
  id: string;
  name: string;
  categoryId: string;
}

interface Account {
  id: string;
  name: string;
  type: 'Bank' | 'Credit Card';
  balance?: number;
  usedAmount?: number;
  totalLimit?: number;
}

interface AllTransactionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTransactionUpdated?: () => void;
  expenseCategories: Category[];
  expenseSubCategories: SubCategory[];
  incomeCategories: Category[];
  incomeSubCategories: SubCategory[];
  bankAccounts: Account[];
  creditCards: Account[];
}

export function AllTransactionsDialog({
  open,
  onOpenChange,
  onTransactionUpdated,
  expenseCategories,
  expenseSubCategories,
  incomeCategories,
  incomeSubCategories,
  bankAccounts,
  creditCards,
}: AllTransactionsDialogProps) {
  const { toast } = useToast();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDuplicatePreviewOpen, setIsDuplicatePreviewOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [investmentAccounts, setInvestmentAccounts] = useState<{ id: string; name: string }[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [viewDetailsOpen, setViewDetailsOpen] = useState(false);
  const [viewDetailsTransaction, setViewDetailsTransaction] = useState<Transaction | null>(null);
  const [typeFilter, setTypeFilter] = useState<'All' | 'Income' | 'Expense' | 'Investment' | 'Transfer' | 'Splitwise Settlement'>('All');
  const [accountFilter, setAccountFilter] = useState<string>('All');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const monthMap = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    return monthMap[new Date().getMonth()];
  });
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());

  const combinedAccounts = [
    ...bankAccounts.map(acc => ({ ...acc, type: "Bank" as const })),
    ...creditCards.map(card => ({ ...card, type: "Credit Card" as const }))
  ];

  // State for AddExpenseDialog
  const [isExpenseEditDialogOpen, setIsExpenseEditDialogOpen] = useState(false);
  const [editingExpenseData, setEditingExpenseData] = useState<Transaction | null>(null);
  const [isDuplicatingExpense, setIsDuplicatingExpense] = useState(false);
  const [duplicatingExpenseData, setDuplicatingExpenseData] = useState<Transaction | null>(null);

  // State for AddIncomeDialog
  const [isIncomeEditDialogOpen, setIsIncomeEditDialogOpen] = useState(false);
  const [editingIncomeData, setEditingIncomeData] = useState<Transaction | null>(null);
  const [isDuplicatingIncome, setIsDuplicatingIncome] = useState(false);
  const [duplicatingIncomeData, setDuplicatingIncomeData] = useState<Transaction | null>(null);

  // State for AddInvestmentDialog
  const [isInvestmentEditDialogOpen, setIsInvestmentEditDialogOpen] = useState(false);
  const [editingInvestmentData, setEditingInvestmentData] = useState<Transaction | null>(null);
  const [isDuplicatingInvestment, setIsDuplicatingInvestment] = useState(false);
  const [duplicatingInvestmentData, setDuplicatingInvestmentData] = useState<Transaction | null>(null);

  useEffect(() => {
    if (open) {
      fetchTransactions();
      fetchInvestmentAccounts();
    }
  }, [open, selectedMonth, selectedYear]);

  // Compute the filtered transactions list
  const filteredTransactions = transactions
    .filter(tx => typeFilter === 'All' || tx.type === typeFilter)
    .filter(tx => accountFilter === 'All' || tx.accountId === accountFilter);

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(filteredTransactions.map(tx => tx.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const handleBulkDeleteConfirm = async () => {
    if (selectedIds.size === 0) return;

    setIsBulkDeleting(true);
    try {
      const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
      const deleteUrl = configuredDomain
        ? new URL('/api/delete-transactions', configuredDomain).toString()
        : '/api/delete-transactions';
      const res = await fetch(deleteUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: Array.from(selectedIds).map(Number),
        }),
      });

      const data = await res.json();

      if (res.ok) {
        toast({
          title: "Success",
          description: data.message || `${selectedIds.size} transaction(s) deleted`,
        });
        setSelectedIds(new Set());
        fetchTransactions();
        onTransactionUpdated?.();
      } else {
        toast({
          variant: "destructive",
          title: "Error",
          description: data.error || "Failed to delete transactions",
        });
      }
    } catch (error) {
      console.error("Error bulk deleting transactions:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "An error occurred while deleting transactions",
      });
    } finally {
      setIsBulkDeleting(false);
      setBulkDeleteConfirmOpen(false);
    }
  };

  const fetchTransactions = async () => {
    setIsLoading(true);
    setSelectedIds(new Set());
    try {
      const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
      if (!configuredDomain) {
        return;
      }

      const url = new URL('/api/transactions', configuredDomain);
      url.searchParams.set('month', selectedMonth);
      url.searchParams.set('year', String(selectedYear));

      const res = await fetch(url.toString());
      const data = await res.json();

      if (res.ok) {
        setTransactions(data.transactions || []);
      } else {
        toast({
          variant: "destructive",
          title: "Error",
          description: data.error || "Failed to fetch transactions",
        });
      }
    } catch (error) {
      console.error("Error fetching transactions:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "An error occurred while fetching transactions",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const fetchInvestmentAccounts = async () => {
    try {
      const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
      if (!configuredDomain) return;

      const res = await fetch(new URL('/api/bank-details', configuredDomain).toString());
      const data = await res.json();
      if (res.ok) {
        setInvestmentAccounts(data.investmentAccounts || []);
      } else {
        console.error("Failed to fetch investment accounts:", data);
      }
    } catch (error) {
      console.error("Error fetching investment accounts:", error);
    }
  };

  const handleEdit = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    
    console.log('Editing transaction:', transaction);
    console.log('Investment Account ID:', transaction.investmentAccountId);
    console.log('Splitwise Group ID:', transaction.splitwiseGroupId);
    console.log('Splitwise Users:', transaction.splitwiseUserIds);
    
    if (transaction.type === 'Expense') {
      setEditingExpenseData(transaction);
      setIsExpenseEditDialogOpen(true);
      return;
    } else if (transaction.type === 'Income') {
      setEditingIncomeData(transaction);
      setIsIncomeEditDialogOpen(true);
      return;
    } else if (transaction.type === 'Investment') {
      setEditingInvestmentData(transaction);
      setIsInvestmentEditDialogOpen(true);
      return;
    }
    
    setIsEditDialogOpen(true);
  };

  const handleDuplicate = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    
    console.log('Duplicating transaction:', transaction);
    console.log('Investment Account ID:', transaction.investmentAccountId);
    
    if (transaction.type === 'Expense') {
      setDuplicatingExpenseData(transaction);
      setIsDuplicatingExpense(true);
      return;
    } else if (transaction.type === 'Income') {
      setDuplicatingIncomeData(transaction);
      setIsDuplicatingIncome(true);
      return;
    } else if (transaction.type === 'Investment') {
      setDuplicatingInvestmentData(transaction);
      setIsDuplicatingInvestment(true);
      return;
    }
    
    setIsDuplicatePreviewOpen(true);
  };

  const handleDeleteClick = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    setDeleteConfirmOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!selectedTransaction) return;

    setIsSaving(true);
    try {
      const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
      const deleteUrl = configuredDomain
        ? new URL('/api/delete-transactions', configuredDomain).toString()
        : '/api/delete-transactions';
      const res = await fetch(deleteUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [parseInt(selectedTransaction.id, 10)] }),
      });

      const data = await res.json();

      if (res.ok) {
        toast({
          title: "Success",
          description: "Transaction deleted successfully",
        });
        fetchTransactions();
        onTransactionUpdated?.();
      } else {
        toast({
          variant: "destructive",
          title: "Error",
          description: data.error || "Failed to delete transaction",
        });
      }
    } catch (error) {
      console.error("Error deleting transaction:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "An error occurred while deleting transaction",
      });
    } finally {
      setIsSaving(false);
      setDeleteConfirmOpen(false);
      setSelectedTransaction(null);
    }
  };

  const handleSaveEdit = async (values: any) => {
    if (!selectedTransaction) return;

    setIsSaving(true);
    try {
      let apiEndpoint = '';
      let payload: any = {};

      if (selectedTransaction.type === 'Expense') {
        // This branch is no longer used as expense editing is handled by AddExpenseDialog
        return;
      } else if (selectedTransaction.type === 'Income') {
        const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
        apiEndpoint = configuredDomain
          ? new URL('/api/transactions/income', configuredDomain).toString()
          : '/api/transactions/income';
        payload = {
          id: selectedTransaction.id,
          amount: parseFloat(values.amount),
          categoryId: values.category,
          subCategoryId: values.subCategory,
          accountId: values.account,
          date: format(values.date, 'yyyy-MM-dd'),
          notes: values.description,
        };
      } else if (selectedTransaction.type === 'Investment') {
        const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
        apiEndpoint = configuredDomain
          ? new URL('/api/transactions/investment', configuredDomain).toString()
          : '/api/transactions/investment';
        payload = {
          id: selectedTransaction.id,
          amount: parseFloat(values.amount),
          investmentAccountId: values.investmentAccount,
          fromAccountId: values.account,
          date: format(values.date, 'yyyy-MM-dd'),
          notes: values.description,
        };
      }

      const res = await fetch(apiEndpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.ok) {
        toast({
          title: "Success",
          description: "Transaction updated successfully",
        });
        fetchTransactions();
        onTransactionUpdated?.();
        setIsEditDialogOpen(false);
        setSelectedTransaction(null);
      } else {
        toast({
          variant: "destructive",
          title: "Error",
          description: data.error || "Failed to update transaction",
        });
      }
    } catch (error) {
      console.error("Error updating transaction:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "An error occurred while updating transaction",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDuplicate = async (values: any) => {
    if (!selectedTransaction) return;

    setIsSaving(true);
    try {
      let apiEndpoint = '';
      let payload: any = {};

      if (selectedTransaction.type === 'Expense') {
        const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
        apiEndpoint = configuredDomain
          ? new URL('/api/transactions/expense', configuredDomain).toString()
          : '/api/transactions/expense';
        const selectedAccount = combinedAccounts.find(acc => acc.id === values.account);
        payload = {
          amount: parseFloat(values.amount),
          categoryId: values.category,
          subCategoryId: values.subCategory,
          account: {
            id: values.account,
            type: selectedAccount?.type || 'Bank',
          },
          date: format(values.date, 'yyyy-MM-dd'),
          description: values.description,
        };
      } else if (selectedTransaction.type === 'Income') {
        const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
        apiEndpoint = configuredDomain
          ? new URL('/api/transactions/income', configuredDomain).toString()
          : '/api/transactions/income';
        payload = {
          amount: parseFloat(values.amount),
          categoryId: values.category,
          subCategoryId: values.subCategory,
          accountId: values.account,
          date: format(values.date, 'yyyy-MM-dd'),
          notes: values.description,
        };
      } else if (selectedTransaction.type === 'Investment') {
        const configuredDomain = window.localStorage.getItem('finance-server-domain') || '';
        apiEndpoint = configuredDomain
          ? new URL('/api/transactions/investment', configuredDomain).toString()
          : '/api/transactions/investment';
        payload = {
          amount: parseFloat(values.amount),
          investmentAccountId: values.investmentAccount,
          fromAccountId: values.account,
          date: format(values.date, 'yyyy-MM-dd'),
          notes: values.description,
        };
      }

      const res = await fetch(apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.ok) {
        toast({
          title: "Success",
          description: "Transaction duplicated successfully",
        });
        fetchTransactions();
        onTransactionUpdated?.();
        setIsDuplicatePreviewOpen(false);
        setSelectedTransaction(null);
      } else {
        toast({
          variant: "destructive",
          title: "Error",
          description: data.error || "Failed to duplicate transaction",
        });
      }
    } catch (error) {
      console.error("Error duplicating transaction:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "An error occurred while duplicating transaction",
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Handler for expense edits via AddExpenseDialog
  const handleExpenseUpdated = async () => {
    await fetchTransactions();
    onTransactionUpdated?.();
    setIsExpenseEditDialogOpen(false);
    setEditingExpenseData(null);
    setIsDuplicatingExpense(false);
    setDuplicatingExpenseData(null);
    toast({
      title: "Success",
      description: isDuplicatingExpense ? "Expense duplicated successfully" : "Expense updated successfully",
    });
  };

  // Handler for income edits via AddIncomeDialog
  const handleIncomeUpdated = async () => {
    await fetchTransactions();
    onTransactionUpdated?.();
    setIsIncomeEditDialogOpen(false);
    setEditingIncomeData(null);
    setIsDuplicatingIncome(false);
    setDuplicatingIncomeData(null);
    toast({
      title: "Success",
      description: isDuplicatingIncome ? "Income duplicated successfully" : "Income updated successfully",
    });
  };

  // Handler for investment edits via AddInvestmentDialog
  const handleInvestmentUpdated = async () => {
    await fetchTransactions();
    onTransactionUpdated?.();
    setIsInvestmentEditDialogOpen(false);
    setEditingInvestmentData(null);
    setIsDuplicatingInvestment(false);
    setDuplicatingInvestmentData(null);
    toast({
      title: "Success",
      description: isDuplicatingInvestment ? "Investment duplicated successfully" : "Investment updated successfully",
    });
  };

  const getTypeBadgeVariant = (type: string) => {
    switch (type) {
      case 'Income':
        return 'default';
      case 'Expense':
        return 'destructive';
      case 'Investment':
        return 'secondary';
      case 'Splitwise Settlement':
        return 'outline';
      default:
        return 'outline';
    }
  };

  const renderEditForm = () => {
    // All transaction types now use their own dedicated dialogs
    // Expenses: AddExpenseDialog
    // Income: AddIncomeDialog
    // Investment: AddInvestmentDialog
    return null;
  };

  const renderDuplicateForm = () => {
    // All transaction types now use their own dedicated dialogs
    // Expenses: AddExpenseDialog
    // Income: AddIncomeDialog
    // Investment: AddInvestmentDialog
    return null;
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[95vw] max-h-[90vh] flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>All Transactions</DialogTitle>
            <DialogDescription>
              View, edit, delete, or duplicate your transactions.
            </DialogDescription>
            <div className="flex gap-4 mt-4">
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Month</label>
                <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="jan">January</SelectItem>
                    <SelectItem value="feb">February</SelectItem>
                    <SelectItem value="mar">March</SelectItem>
                    <SelectItem value="apr">April</SelectItem>
                    <SelectItem value="may">May</SelectItem>
                    <SelectItem value="jun">June</SelectItem>
                    <SelectItem value="jul">July</SelectItem>
                    <SelectItem value="aug">August</SelectItem>
                    <SelectItem value="sep">September</SelectItem>
                    <SelectItem value="oct">October</SelectItem>
                    <SelectItem value="nov">November</SelectItem>
                    <SelectItem value="dec">December</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Year</label>
                <Select value={selectedYear.toString()} onValueChange={(val) => setSelectedYear(parseInt(val))}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select year" />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - i).map((year) => (
                      <SelectItem key={year} value={year.toString()}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Type</label>
                <Select value={typeFilter} onValueChange={(val) => setTypeFilter(val as typeof typeFilter)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Filter by type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">All Types</SelectItem>
                    <SelectItem value="Income">Income</SelectItem>
                    <SelectItem value="Expense">Expense</SelectItem>
                    <SelectItem value="Investment">Investment</SelectItem>
                    <SelectItem value="Transfer">Transfer</SelectItem>
                    <SelectItem value="Splitwise Settlement">Splitwise Settlement</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Account</label>
                <Select value={accountFilter} onValueChange={setAccountFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Filter by account" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">All Accounts</SelectItem>
                    {bankAccounts.length > 0 && (
                      <>
                        <SelectItem value="__bank_header" disabled className="font-semibold text-xs text-muted-foreground">
                          — Bank Accounts —
                        </SelectItem>
                        {bankAccounts.map((acc) => (
                          <SelectItem key={acc.id} value={acc.id}>
                            {acc.name}
                          </SelectItem>
                        ))}
                      </>
                    )}
                    {creditCards.length > 0 && (
                      <>
                        <SelectItem value="__cc_header" disabled className="font-semibold text-xs text-muted-foreground">
                          — Credit Cards —
                        </SelectItem>
                        {creditCards.map((card) => (
                          <SelectItem key={card.id} value={card.id}>
                            {card.name}
                          </SelectItem>
                        ))}
                      </>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </DialogHeader>
          {selectedIds.size > 0 && (
            <div className="px-6 pb-2 flex items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {selectedIds.size} transaction{selectedIds.size > 1 ? 's' : ''} selected
              </span>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDeleteConfirmOpen(true)}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Bulk Delete
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedIds(new Set())}
              >
                Clear Selection
              </Button>
            </div>
          )}
          <div className="flex-1 overflow-y-auto px-6 pb-6">
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : transactions.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <p className="text-muted-foreground">No transactions found for this month.</p>
              </div>
            ) : (
              <div className="border rounded-md">
                <Table>
                  <TableHeader className="sticky top-0 bg-background z-10">
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          checked={
                            filteredTransactions.length > 0 &&
                            filteredTransactions.every(tx => selectedIds.has(tx.id))
                          }
                          onCheckedChange={(checked) => handleSelectAll(!!checked)}
                          aria-label="Select all"
                        />
                      </TableHead>
                      <TableHead>ID</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Splitwise</TableHead>
                      <TableHead className="text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTransactions.map((transaction) => (
                      <TableRow key={transaction.id} className={selectedIds.has(transaction.id) ? 'bg-muted/50' : ''}>
                        <TableCell className="w-10">
                          <Checkbox
                            checked={selectedIds.has(transaction.id)}
                            onCheckedChange={(checked) => handleSelectOne(transaction.id, !!checked)}
                            aria-label={`Select transaction ${transaction.id}`}
                          />
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {transaction.id}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {transaction.date || 'N/A'}
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={getTypeBadgeVariant(transaction.type)}
                            className={transaction.type === 'Income' ? 'bg-green-600 text-white hover:bg-green-600/80' : transaction.type === 'Splitwise Settlement' ? 'bg-orange-600 text-white hover:bg-orange-600/80' : ''}
                          >
                            {transaction.type}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs truncate">
                          {transaction.description}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium">{transaction.category}</span>
                            {transaction.subCategory && (
                              <span className="text-xs text-muted-foreground">
                                {transaction.subCategory}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {transaction.type === 'Investment' ? (
                            <div className="flex flex-col">
                              <span className="text-xs text-muted-foreground">From:</span>
                              <span className="font-medium">{transaction.accountName || 'N/A'}</span>
                              <span className="text-xs text-muted-foreground mt-1">To:</span>
                              <span className="font-medium">{transaction.investmentAccountName || 'N/A'}</span>
                            </div>
                          ) : (
                            <span>{transaction.accountName || 'N/A'}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          ₹{transaction.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell>
                          {transaction.splitwiseDetails && transaction.splitwiseDetails.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1">
                                <Users className="h-3 w-3 text-orange-500" />
                                <span className="text-xs font-medium text-orange-600">Split</span>
                              </div>
                              {transaction.splitwiseDetails.map((detail, idx) => (
                                <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                                  <span className="text-muted-foreground truncate max-w-[80px]">{detail.friendName}</span>
                                  <span className="font-medium text-orange-600 whitespace-nowrap">₹{detail.splitAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-center gap-2">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                setViewDetailsTransaction(transaction);
                                setViewDetailsOpen(true);
                              }}
                              title="View Details"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleEdit(transaction)}
                              title="Edit"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDuplicate(transaction)}
                              title="Duplicate"
                            >
                              <Copy className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteClick(transaction)}
                              title="Delete"
                              className="text-destructive hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Transaction</DialogTitle>
            <DialogDescription>
              Make changes to this {selectedTransaction?.type.toLowerCase()} transaction.
            </DialogDescription>
          </DialogHeader>
          {renderEditForm()}
        </DialogContent>
      </Dialog>

      {/* Duplicate Preview Dialog */}
      <Dialog open={isDuplicatePreviewOpen} onOpenChange={setIsDuplicatePreviewOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Duplicate Transaction</DialogTitle>
            <DialogDescription>
              Preview and modify this {selectedTransaction?.type.toLowerCase()} before creating a duplicate.
            </DialogDescription>
          </DialogHeader>
          {renderDuplicateForm()}
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <AlertDialog open={bulkDeleteConfirmOpen} onOpenChange={setBulkDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedIds.size} transaction{selectedIds.size > 1 ? 's' : ''}?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete the selected transaction{selectedIds.size > 1 ? 's' : ''}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBulkDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDeleteConfirm}
              disabled={isBulkDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isBulkDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete {selectedIds.size} transaction{selectedIds.size > 1 ? 's' : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete the transaction.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirm}
              disabled={isSaving}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* AddExpenseDialog for editing expenses */}
      {editingExpenseData && (
        <AddExpenseDialog
          open={isExpenseEditDialogOpen}
          onOpenChange={(open) => {
            setIsExpenseEditDialogOpen(open);
            if (!open) {
              setEditingExpenseData(null);
            }
          }}
          categories={expenseCategories.map(cat => ({ id: cat.id, name: cat.name }))}
          subCategories={expenseSubCategories.map(sub => ({ 
            id: sub.id, 
            name: sub.name, 
            categoryId: sub.categoryId 
          }))}
          accounts={combinedAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: acc.type,
            balance: acc.balance,
            usedAmount: acc.usedAmount,
            totalLimit: acc.totalLimit
          }))}
          onExpenseAdded={handleExpenseUpdated}
          editTransactionId={editingExpenseData.id}
          initialValues={{
            amount: editingExpenseData.amount,
            date: editingExpenseData.date ? parse(editingExpenseData.date, 'yyyy-MM-dd', new Date()) : new Date(),
            time: editingExpenseData.time || format(new Date(), 'HH:mm'),
            description: editingExpenseData.description,
            accountId: editingExpenseData.accountId || '',
            categoryId: editingExpenseData.categoryId || '',
            subCategoryId: editingExpenseData.subCategoryId || '',
            capId: editingExpenseData.capId || undefined,
            includeSplitwise: !!(editingExpenseData.splitwiseDetails && editingExpenseData.splitwiseDetails.length > 0),
            splitwiseGroupId: editingExpenseData.splitwiseGroupId || '',
            splitwiseUserIds: editingExpenseData.splitwiseDetails
              ? editingExpenseData.splitwiseDetails.map(d => d.splitwiseFriendId)
              : [],
            splitType: editingExpenseData.splitType || 'custom',
            customAmounts: editingExpenseData.splitwiseDetails
              ? Object.fromEntries(editingExpenseData.splitwiseDetails.map(d => [d.splitwiseFriendId, d.splitAmount]))
              : {},
          }}
        />
      )}

      {/* AddExpenseDialog for duplicating expenses */}
      {duplicatingExpenseData && (
        <AddExpenseDialog
          open={isDuplicatingExpense}
          onOpenChange={(open) => {
            setIsDuplicatingExpense(open);
            if (!open) {
              setDuplicatingExpenseData(null);
            }
          }}
          categories={expenseCategories.map(cat => ({ id: cat.id, name: cat.name }))}
          subCategories={expenseSubCategories.map(sub => ({ 
            id: sub.id, 
            name: sub.name, 
            categoryId: sub.categoryId 
          }))}
          accounts={combinedAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: acc.type,
            balance: acc.balance,
            usedAmount: acc.usedAmount,
            totalLimit: acc.totalLimit
          }))}
          onExpenseAdded={handleExpenseUpdated}
          initialValues={{
            amount: duplicatingExpenseData.amount,
            date: new Date(), // Use current date for duplication
            description: duplicatingExpenseData.description,
            accountId: duplicatingExpenseData.accountId || '',
            categoryId: duplicatingExpenseData.categoryId || '',
            subCategoryId: duplicatingExpenseData.subCategoryId || '',
            includeSplitwise: false,
            splitwiseGroupId: '',
            splitwiseUserIds: [],
            splitType: 'equal',
            customAmounts: {},
          }}
        />
      )}

      {/* AddIncomeDialog for editing income */}
      {editingIncomeData && (
        <AddIncomeDialog
          open={isIncomeEditDialogOpen}
          onOpenChange={(open) => {
            setIsIncomeEditDialogOpen(open);
            if (!open) {
              setEditingIncomeData(null);
            }
          }}
          categories={incomeCategories.map(cat => ({ id: cat.id, name: cat.name }))}
          subCategories={incomeSubCategories.map(sub => ({ 
            id: sub.id, 
            name: sub.name, 
            categoryId: sub.categoryId 
          }))}
          accounts={combinedAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: acc.type
          }))}
          onIncomeAdded={handleIncomeUpdated}
          editTransactionId={editingIncomeData.id}
          initialValues={{
            amount: editingIncomeData.amount,
            date: editingIncomeData.date ? parse(editingIncomeData.date, 'yyyy-MM-dd', new Date()) : new Date(),
            time: editingIncomeData.time || format(new Date(), 'HH:mm'),
            description: editingIncomeData.description,
            accountId: editingIncomeData.accountId || '',
            categoryId: editingIncomeData.categoryId || '',
            subCategoryId: editingIncomeData.subCategoryId || '',
          }}
        />
      )}

      {/* AddIncomeDialog for duplicating income */}
      {duplicatingIncomeData && (
        <AddIncomeDialog
          open={isDuplicatingIncome}
          onOpenChange={(open) => {
            setIsDuplicatingIncome(open);
            if (!open) {
              setDuplicatingIncomeData(null);
            }
          }}
          categories={incomeCategories.map(cat => ({ id: cat.id, name: cat.name }))}
          subCategories={incomeSubCategories.map(sub => ({ 
            id: sub.id, 
            name: sub.name, 
            categoryId: sub.categoryId 
          }))}
          accounts={combinedAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: acc.type
          }))}
          onIncomeAdded={handleIncomeUpdated}
          initialValues={{
            amount: duplicatingIncomeData.amount,
            date: new Date(), // Use current date for duplication
            description: duplicatingIncomeData.description,
            accountId: duplicatingIncomeData.accountId || '',
            categoryId: duplicatingIncomeData.categoryId || '',
            subCategoryId: duplicatingIncomeData.subCategoryId || '',
          }}
        />
      )}

      {/* AddInvestmentDialog for editing investment */}
      {editingInvestmentData && (
        <AddInvestmentDialog
          open={isInvestmentEditDialogOpen}
          onOpenChange={(open) => {
            setIsInvestmentEditDialogOpen(open);
            if (!open) {
              setEditingInvestmentData(null);
            }
          }}
          investmentCategories={investmentAccounts.map(acc => ({ id: acc.id, name: acc.name }))}
          accounts={bankAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: 'Bank' as const
          }))}
          onInvestmentAdded={handleInvestmentUpdated}
          editTransactionId={editingInvestmentData.id}
          initialValues={{
            amount: editingInvestmentData.amount,
            date: editingInvestmentData.date ? parse(editingInvestmentData.date, 'yyyy-MM-dd', new Date()) : new Date(),
            time: editingInvestmentData.time || format(new Date(), 'HH:mm'),
            description: editingInvestmentData.description,
            accountId: editingInvestmentData.accountId || '',
            investmentAccountId: editingInvestmentData.investmentAccountId || '',
          }}
        />
      )}

      {/* AddInvestmentDialog for duplicating investment */}
      {duplicatingInvestmentData && (
        <AddInvestmentDialog
          open={isDuplicatingInvestment}
          onOpenChange={(open) => {
            setIsDuplicatingInvestment(open);
            if (!open) {
              setDuplicatingInvestmentData(null);
            }
          }}
          investmentCategories={investmentAccounts.map(acc => ({ id: acc.id, name: acc.name }))}
          accounts={bankAccounts.map(acc => ({
            id: acc.id,
            name: acc.name,
            type: 'Bank' as const
          }))}
          onInvestmentAdded={handleInvestmentUpdated}
          initialValues={{
            amount: duplicatingInvestmentData.amount,
            date: new Date(), // Use current date for duplication
            description: duplicatingInvestmentData.description,
            accountId: duplicatingInvestmentData.accountId || '',
            investmentAccountId: duplicatingInvestmentData.investmentAccountId || '',
          }}
        />
      )}

      {/* View Transaction Details Dialog */}
      <ViewTransactionDetailsDialog
        open={viewDetailsOpen}
        onOpenChange={setViewDetailsOpen}
        transaction={viewDetailsTransaction}
      />
    </>
  );
}
